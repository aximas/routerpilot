# Router-side setup: what to enable so RouterPilot can show it

RouterPilot can only show what the router reports. Some data is off by default
in the router's own admin page. This file lists every such case found so far,
what you see in the panel when it is missing, and what to switch on.

Status: **verified** = confirmed on a real router during development;
**from docs** = follows the vendor's documented behaviour but nobody has run it on hardware yet.

## TP-Link (Archer C50, C55 and similar, "cgi_gdpr" web UI)

| You see | Cause | What to do | Status |
| --- | --- | --- | --- |
| Devices have no speed and no traffic totals | **Traffic Statistics** is off on the router. Reading its table (`STAT_ENTRY`) answers HTTP 500 | In the router's admin page open *System Tools → Traffic Statistics* and enable it. Set the time interval (RouterPilot assumes 10 s if it cannot read it). Entries appear after the first interval and only for devices that moved traffic | verified (Archer C55) |
| Speed is wrong by a constant factor | The statistics interval is not 10 s and RouterPilot could not read it (`STAT_CFG`) | Use the default 10 s, or run `routerpilot raw STAT_CFG` and report the output | open question |
| Error "Another administrator is logged in" / "Только один администратор" | The router allows **one admin session at a time**: its web page in a browser tab, the Tether app, or a session left by a crashed run | Close the router page or app. A forgotten session expires by itself after a few minutes. RouterPilot logs out after 20 s of inactivity and when it stops | verified (message from the router's own login page) |
| Error "The router blocked logins after too many wrong passwords" | Ten wrong passwords: the router locks logins for a while | Wait, then check the password. The panel shows the minutes left | from docs (login page logic) |
| Devices show as "Unknown" with only a manufacturer | The device does not send a hostname in DHCP (smart speakers, floor heating, many IoT devices) | Rename it in the panel (button *Rename*); the name is kept by MAC address | verified |
| A device flips between several IP addresses | The router gives it a new lease | In the router: *DHCP → Address Reservation* (bind the MAC to an IP). Not required by RouterPilot | general advice |
| `Cannot reach the router ... terminated` / `Invalid character in chunk size` | The firmware sends malformed HTTP on large answers | Nothing to configure: RouterPilot switches to a tolerant client by itself and logs `switching to the tolerant client` | verified (Archer C55) |
| Wi-Fi client counters are there, wired ones are not | Packet counters exist only for Wi-Fi associations | Enable Traffic Statistics (first row) to get wired devices too | verified |

## OpenWrt (experimental driver)

| You see | Cause | What to do | Status |
| --- | --- | --- | --- |
| "This router has no /ubus endpoint" | The web server has no ubus module | Install LuCI (it brings `uhttpd-mod-ubus` and `rpcd`) | from docs |
| Wi-Fi clients are listed as wired, no band, no packet counters | The `iwinfo` ubus plugin is missing | Install `rpcd-mod-iwinfo` | from docs |
| Devices have no names | `luci-rpc` is missing, and the DHCP lease file is not readable | Install `luci-mod-rpc` (or `rpcd-mod-luci`) | from docs |
| Wired devices missing | The ARP table cannot be read through the `file` ubus object | Log in as `root` (or give the user read access to `/proc/net/arp` in rpcd ACLs) | from docs |
| Wrong password | rpcd answers "permission denied" | Use the same login as LuCI (`root`) | from docs |

## MikroTik RouterOS 7.1+ (experimental driver)

| You see | Cause | What to do | Status |
| --- | --- | --- | --- |
| "This router has no REST API" | RouterOS 6, or the web service is off | Use RouterOS 7.1 or newer. In *IP → Services* enable `www` (http) or `www-ssl` | from docs |
| Certificate errors with https | Self-signed certificate | Use `http://` on your own LAN, or install a trusted certificate. RouterPilot does not skip certificate checks | from docs |
| Cannot sign in | The default `admin` account has an empty password and RouterPilot requires a password | Set a password for the user (a good idea anyway) | from docs |
| Wi-Fi clients missing | Both Wi-Fi stacks are read (`wifi` package on 7.13+, legacy `wireless`); the user needs read access to them | Use a user in a group with `read` and `rest-api` policies | from docs |

## Keenetic (experimental driver)

| You see | Cause | What to do | Status |
| --- | --- | --- | --- |
| "is this a Keenetic router?" | The address is not the router's web interface | Use the address from the router's label, usually `http://192.168.1.1` or `http://my.keenetic.net` | from docs |
| Wrong password, although it is right | The panel signs in as `admin`; another user needs its own name in the *Login* field | Use an account from *Management → Users* that may use the web interface | from docs |
| Devices missing or all "wired" | The list comes from the home-segment host table; a host appears only while it is active | Check *My networks and Wi-Fi → Devices* in the router's page: what is shown there is what RouterPilot sees | from docs |
| Wi-Fi networks are empty | The firmware names its access points differently | Run `routerpilot raw show/interface` and report the output | open question |

## ASUS, AsusWRT stock or Merlin (experimental driver)

| You see | Cause | What to do | Status |
| --- | --- | --- | --- |
| "The router refuses sign-in for now ... captcha" | Several wrong passwords: the router asks for a captcha on its own page and rejects every automated sign-in until it is solved or the lock expires | Open the router's web page once, sign in there (solve the captcha), then connect again | from docs |
| Wrong password, although it is right | The router's admin login is not always `admin`, and the Wi-Fi password is a different one | Use the login and password of the router's web page, not of Wi-Fi | from docs |
| "no AsusWRT web API" or connection refused | The web page runs on another port or only over https | Put the address with the port, e.g. `http://192.168.50.1:8443`, or `https://...` (*Administration → System → Web access*) | from docs |
| A device on the 6 GHz band shows as 5 GHz and its radio is missing | 6 GHz is not modelled yet | Nothing to do: devices are listed, radios of other bands work | known gap |
| Names are the router's "nicknames" | The panel prefers the name you gave in the ASUS page, then the DHCP name | Rename in either place | from docs |

## The panel itself

| You see | Cause | What to do |
| --- | --- | --- |
| Gaps ("no data") in History | The server was not running (computer asleep or off); history is recorded only while `routerpilot` runs | Keep it running, or accept the gaps. Interval: `--history-interval <minutes>` |
| Outages in Internet monitoring that are not real | A firewall blocks outbound TCP 443 to `1.1.1.1`, `8.8.8.8`, `9.9.9.9` | Pick reachable hosts: `--monitor-targets host1,host2` |
| Monitoring shows a problem but the router is fine | Monitoring runs **from this computer**: it measures this computer's path to the internet (cable, Wi-Fi, router, provider) | Check the WAN line on the page: it is the router's own view |
| No Wi-Fi air scan or hidden network names | Operating-system permissions | See "Scanning the air per OS" in the README (Windows 11 and macOS need location access) |
| Air scan works but nothing else | No router connected | Connect a router on the first screen; scan and LAN list work without one |

## Adding to this list

When a driver or page needs something enabled on the router, add a row here
and, if it is likely to confuse people, a hint in the panel (see
`apps/web/src/i18n.tsx`, keys starting with `hint`).
