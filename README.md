# RouterPilot

**An open source panel for your home Wi-Fi router.** See who is on your network, find the free Wi-Fi channel and switch to it in one click, get warned when an unknown device joins.

[Русская версия](README.ru.md)

![RouterPilot panel](docs/screenshot.png)

## Screenshots

| Devices (dark) | Devices (light) |
|---|---|
| ![Devices, dark theme](docs/screenshots/devices-dark.jpg) | ![Devices, light theme](docs/screenshots/devices-light.jpg) |
| **Device history** | **Wi-Fi channels** |
| ![Device history, dark theme](docs/screenshots/history-dark.jpg) | ![Wi-Fi channels, light theme](docs/screenshots/wifi-light.jpg) |

Taken in demo mode (`pnpm demo`), with an emulated router.

On a phone the navigation moves to the bottom bar, and a finger can slide along a chart to read values:

<img src="docs/screenshots/mobile-devices-dark.jpg" alt="Devices on a phone, dark theme" width="280"> <img src="docs/screenshots/mobile-monitoring-light-ru.jpg" alt="Internet monitoring on a phone, light theme, Russian" width="280">

## What it does

- **Air scan.** Your computer's Wi-Fi adapter listens to the neighbours, RouterPilot draws them the way Wi-Fi analyzers do and tells you which channel is the quietest. If switching is worth it, one button applies the new channel on the router.
- **Who is connected.** Every device with its name, manufacturer, IP, connection type (cable, 2.4 GHz, 5 GHz, guest) and traffic. Give devices your own names ("Mom's phone").
- **New device alerts.** The first time you open the panel, the devices already online are remembered. Anything that joins later is flagged until you confirm it is yours.
- **History.** When each device was online over the last hours or days, a join/leave log, and an activity chart per device. Stored on your computer (SQLite), nothing is sent anywhere.
- **Internet monitoring.** Once a minute your computer measures the delay to public servers and the panel shows availability, latency and every outage. When the router is connected, its own WAN state is recorded too.
- **Groups and icons.** Tell a speaker from a camera at a glance; group devices ("Smart home", "Kids"). Icons are guessed from the name and manufacturer, and you can change them.
- **Wi-Fi control.** Turn the main and guest networks on and off, reboot the router.
- **Works without a password too.** Without router access you still get the air scan and a list of devices found on the network.

Everything runs on your computer. The router password never leaves it.

## Supported routers

| Router | Confirmed on | Notes |
| --- | --- | --- |
| TP-Link Archer C55 | **Real router** | The only model confirmed on hardware. Devices, traffic, Wi-Fi, channel change, reboot. `/wifi` may answer HTTP 500 on `LAN_WLAN` (being investigated) |
| TP-Link Archer C50 (v4), TL-WR841N (v14) | Emulator only | Same web UI and protocol as the C55; driver ready, not run on these models |
| Other TP-Link with the same web UI (C20, C24, TL-WR840N…) | Nothing yet | Likely to work, please report |
| **OpenWrt** (any device with LuCI) | Emulator only | *Experimental.* Devices, Wi-Fi, WAN, reboot. Read-only |
| **MikroTik RouterOS 7.1+** (REST API; `wifi` and legacy `wireless`) | Emulator only | *Experimental.* Devices, Wi-Fi, WAN, reboot. Read-only |
| **Keenetic** (NDMS 3.x/4.x, web API) | Emulator only | *Experimental.* Devices, Wi-Fi, WAN, reboot. Read-only |
| **ASUS** (AsusWRT, stock and Merlin) | Emulator only | *Experimental.* Devices, Wi-Fi, WAN, reboot. Read-only |
| **Huawei EchoLife** GPON terminals (HG8145V5, EG8145V5) | Emulator only | *Experimental.* Model, firmware, connected devices. Read-only; written from the login page and from memory of the firmware's data pages, so the device list may need fixing |
| Any other router | n/a | Air scan and network scan only |

A driver moves from *experimental* to *verified* after two independent compatibility reports on different firmware versions.

*Experimental* means the driver follows the vendor's documented API and is verified against an emulator, but nobody has run it on a real router yet. If you try one, please open an issue with the result.

See [what to enable on the router](docs/router-setup.md): some data (traffic, per-device speed) is off by default in the router's admin page.

Want your router supported? See [CONTRIBUTING.md](CONTRIBUTING.md): a driver is one TypeScript class.

## Helping verify a driver

The OpenWrt, MikroTik, Keenetic, ASUS and Huawei drivers were written from the vendors' documentation and tested against emulators only. If you own one of these routers, connect it, open the *Router* page and press **Build report**. The report holds what the driver understood and the raw answers of your router, with addresses, names, network names and keys replaced. Nothing is sent: read it, then paste it into a new issue. That is enough to fix the driver for your firmware.

## Known limitations

- Only the TP-Link Archer C55 has been confirmed on real hardware; the other drivers are experimental.
- On some TP-Link models the Wi-Fi page may answer HTTP 500 for `LAN_WLAN` (under investigation).
- TP-Link per-device traffic is bytes per statistics interval, not split into download and upload; the statistics must be switched on in the router (see `docs/router-setup.md`).
- 6 GHz is not modelled yet.
- Website statistics per device are not available: routers do not provide them.

## Quick start

You need [Node.js 22.5+](https://nodejs.org) and pnpm (`corepack enable`).

```bash
pnpm install
pnpm build
pnpm demo     # try it with the built-in emulated Archer C50, no router needed
pnpm start    # the real thing: opens http://localhost:8787
```

Just want to look around? One command builds the project and opens a fully filled-in demo (a made-up home with 14 devices, names, groups, a week of history, two internet outages; nothing is saved and no router is touched):

```bash
pnpm install && pnpm mock         # opens http://localhost:8788, next to the real panel on 8787
pnpm demo --demo-router asus   # the same panel on another brand: asus, keenetic, mikrotik, openwrt (smaller data)
```

The panel opens in your browser. Pick your router model, enter the address (usually `192.168.0.1`) and the password you use for the router web page.

### Scanning the air per OS

| OS | Tool used | Note |
| --- | --- | --- |
| Windows | `netsh wlan` | Windows 11 needs location access enabled for Wi-Fi scans (Settings → Privacy → Location) |
| macOS | `system_profiler` | Network names may be hidden without location access; channels still work |
| Linux | `nmcli` | Needs NetworkManager |

## How it works

```
apps/web            React panel (Vite)
apps/server         Local Fastify server + `routerpilot` command
packages/core       Shared types, the RouterDriver contract, the channel analyzer
packages/scanner    Router-independent Wi-Fi air scan and LAN discovery
packages/driver-tplink  TP-Link "cgi_gdpr" protocol (RSA + AES), plus a protocol-accurate emulator
packages/driver-openwrt OpenWrt over ubus JSON-RPC, plus an in-process fake router
packages/driver-mikrotik  MikroTik RouterOS 7 over REST, plus an in-process fake router
packages/driver-keenetic  Keenetic (NDMS) over its web API, plus an in-process fake router
```

TP-Link routers allow only one admin session at a time, so the driver logs out after 20 seconds of inactivity: you can still open the router's own page while RouterPilot is running.

Pages of the panel are routes: `/devices`, `/history`, `/monitoring`, `/wifi`, `/router`. Each page loads only its own data, so the router is not asked for things nobody is looking at.

**History and the router's admin session.** A snapshot of the device list is stored every 5 minutes (`--history-interval <min>`), using the answers the panel already fetched when it is open. In the background this costs one short admin login per snapshot; if the router is busy the snapshot is skipped. Use `--no-history` to turn recording and monitoring off. Data lives in `~/.routerpilot/history.db` for 30 days.

The server listens on `127.0.0.1` only. It rejects foreign `Host` headers (DNS rebinding) and state-changing requests without the panel's header (CSRF), so a website you visit cannot reboot your router through it.

## Development

```bash
pnpm test         # unit + protocol + API tests (driver runs against the emulator)
pnpm dev:server   # API with the emulator on :8787
pnpm dev:web      # panel with hot reload on :5173
node apps/server/dist/cli.js raw LAN_WLAN   # dump a raw router object, useful for new firmware
```

## Credits and license

The TP-Link protocol details were learned from [tplinkrouterc6u](https://github.com/AlexandrErohin/TP-Link-Archer-C6U) by Alexandr Erohin (GPL-3.0). Device manufacturers come from the IEEE OUI registry via [oui-data](https://www.npmjs.com/package/oui-data).

RouterPilot is free software under the [GNU GPL v3 or later](LICENSE). It is not affiliated with TP-Link.
