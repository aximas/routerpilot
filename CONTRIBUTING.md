# Contributing

Thanks for helping! The most valuable contributions are **reports from real routers** and **new drivers**.

## Report how RouterPilot works on your router

Open an issue with:

- the exact model and hardware version from the sticker (e.g. "Archer C50 v6.0"),
- the firmware version from the router's status page,
- what worked and what did not.

If something is missing (a channel that cannot be changed, devices without names), attach the raw objects. **Remove your Wi-Fi password and SSID before posting.**

```bash
node apps/server/dist/cli.js raw LAN_WLAN
node apps/server/dist/cli.js raw LAN_HOST_ENTRY
```

## Add a driver for a new router

A driver is one class. The fastest way is to copy `packages/driver-openwrt` (JSON over HTTP) or `packages/driver-mikrotik` (REST) and change the protocol.

1. **Create the package** `packages/driver-<name>/` (copy `package.json` and `tsconfig.json`), and add an alias for it in `vitest.config.ts`.
2. **Extend `BaseRouterDriver`** from `@routerpilot/core`. Every method answers "not supported" until you override it, so list in `capabilities` exactly what you implement:

   ```ts
   class MyDriver extends BaseRouterDriver {
     readonly capabilities = ['info', 'devices'] as const;
     async getInfo() { /* vendor, model, firmware */ }
     async getDevices() { /* mac (lower-case, colon separated), ip, hostname, connection */ }
   }
   ```

   Useful helpers from core: `httpRequest` (timeouts, and a clear `RouterUnreachableError` naming the URL and the cause), `normalizeHost`, `parseMac`, `bandFromFrequency`, `channelFromFrequency`. Throw `AuthError` for a wrong password and `RouterError` for anything else the router refuses.
3. **Export a `DriverDescriptor`** (`id`, `name`, `vendor`, `defaultHost`, `defaultUsername`, `create`) and a `drivers` array from the package, then add it to `apps/server/src/drivers.ts`. Set `maturity: 'experimental'` until someone has run it on a real router; the setup form then shows a warning.
4. **Write a fake router next to the driver** (see `emulator.ts` in the OpenWrt and MikroTik packages: a `fetch` replacement, no sockets) and test against it. Tests must not need real hardware. Include the unhappy paths: wrong password, expired session, optional features missing on some firmware.
5. **Run the contract check** in your tests. It verifies what the panel relies on (MACs normalised and unique, bands valid, unsupported methods refuse politely) and never reboots anything:

   ```ts
   expect(await checkDriverContract(driver)).toEqual([]);
   ```
6. **Keep the router usable for its owner.** Release admin sessions when idle (if the router allows only one), never change settings the user did not ask for, and validate values (channels!) before sending them. A driver that has not been confirmed on hardware should be read-only. Implement `raw(name)` so contributors can dump what the firmware really answers.
7. **Document what the owner must enable on the router** (a feature that is off by default, a package to install, a service to switch on) in `docs/router-setup.md` and `docs/router-setup.ru.md`, with what the panel shows when it is missing. If it is easy to miss, add a hint in the panel too (`hint...` keys in `apps/web/src/i18n.tsx`).
8. **List what a maintainer needs to see** in the driver descriptor's `diagnostics` (names for `raw()`): the *Router* page builds a redacted compatibility report from it, which is how owners of routers nobody on the team has can help verify the driver. Check that your field names are caught by `apps/server/src/redact.ts` (names, network names, keys).

## Code style

- TypeScript strict mode, ESM, no `any`.
- `pnpm test` and `pnpm typecheck` must pass.
- UI text lives in `apps/web/src/i18n.tsx`; add every new string in both Russian and English. Uzbek translations are very welcome.
