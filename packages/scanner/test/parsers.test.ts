import { describe, expect, it } from 'vitest';
import { parseArpTable } from '../src/lan.js';
import { parseNetsh, parseNmcli, parseSystemProfiler } from '../src/wifi.js';

const NETSH_EN = `
Interface name : Wi-Fi
There are 2 networks currently visible.

SSID 1 : HomeNet
    Network type            : Infrastructure
    Authentication          : WPA2-Personal
    Encryption              : CCMP
    BSSID 1                 : 50:c7:bf:8a:2c:01
         Signal             : 92%
         Radio type         : 802.11n
         Band               : 2.4 GHz
         Channel            : 6
         Basic rates (Mbps) : 1 2 5.5 11
    BSSID 2                 : 50:c7:bf:8a:2c:02
         Signal             : 80%
         Radio type         : 802.11ac
         Band               : 5 GHz
         Channel            : 36

SSID 2 :
    Network type            : Infrastructure
    BSSID 1                 : aa:bb:cc:dd:ee:ff
         Signal             : 30%
         Channel            : 11
`;

const NETSH_RU = `
SSID 1 : Uztelecom_5F21
    Тип сети                : Инфраструктура
    Проверка подлинности    : WPA2-Personal
    BSSID 1                 : 9c:a2:f4:11:22:33
         Сигнал             : 64%
         Тип радио          : 802.11n
         Диапазон           : 2,4 ГГц
         Канал              : 1
`;

describe('parseNetsh', () => {
  it('parses English output with several BSSIDs per SSID and hidden SSIDs', () => {
    expect(parseNetsh(NETSH_EN)).toEqual([
      { ssid: 'HomeNet', bssid: '50:c7:bf:8a:2c:01', channel: 6, band: '2.4GHz', signalDbm: -54 },
      { ssid: 'HomeNet', bssid: '50:c7:bf:8a:2c:02', channel: 36, band: '5GHz', signalDbm: -60 },
      { ssid: '', bssid: 'aa:bb:cc:dd:ee:ff', channel: 11, band: '2.4GHz', signalDbm: -85 },
    ]);
  });

  it('parses Russian Windows', () => {
    expect(parseNetsh(NETSH_RU)).toEqual([
      { ssid: 'Uztelecom_5F21', bssid: '9c:a2:f4:11:22:33', channel: 1, band: '2.4GHz', signalDbm: -68 },
    ]);
  });
});

describe('parseNmcli', () => {
  it('handles escaped colons in terse output', () => {
    const out = 'HomeNet:50\\:C7\\:BF\\:8A\\:2C\\:01:6:92\nMy\\:Wifi:AA\\:BB\\:CC\\:DD\\:EE\\:FF:149:40\n';
    expect(parseNmcli(out)).toEqual([
      { ssid: 'HomeNet', bssid: '50:c7:bf:8a:2c:01', channel: 6, band: '2.4GHz', signalDbm: -54 },
      { ssid: 'My:Wifi', bssid: 'aa:bb:cc:dd:ee:ff', channel: 149, band: '5GHz', signalDbm: -80 },
    ]);
  });
});

describe('parseSystemProfiler', () => {
  it('reads current and neighbour networks', () => {
    const json = JSON.stringify({
      SPAirPortDataType: [
        {
          spairport_airport_interfaces: [
            {
              _name: 'en0',
              spairport_current_network_information: {
                _name: 'HomeNet',
                spairport_network_channel: '36 (5GHz, 80MHz)',
                spairport_signal_noise: '-48 dBm / -92 dBm',
              },
              spairport_airport_other_local_wireless_networks: [
                { _name: 'Neighbour', spairport_network_channel: '6 (2GHz, 20MHz)', spairport_signal_noise: '-71 dBm / -95 dBm' },
              ],
            },
          ],
        },
      ],
    });
    expect(parseSystemProfiler(json)).toEqual([
      { ssid: 'HomeNet', channel: 36, band: '5GHz', signalDbm: -48 },
      { ssid: 'Neighbour', channel: 6, band: '2.4GHz', signalDbm: -71 },
    ]);
  });
});

describe('parseArpTable', () => {
  it('parses Windows, macOS and Linux formats', () => {
    const win = '  192.168.0.1           50-c7-bf-8a-2c-01     dynamic\n  192.168.0.255         ff-ff-ff-ff-ff-ff     static';
    const mac = '? (192.168.0.100) at f0:18:98:4a:11:2 on en0 ifscope [ethernet]\n? (192.168.0.9) at (incomplete) on en0';
    const proc = 'IP address  HW type  Flags  HW address  Mask  Device\n192.168.0.5  0x1  0x2  00:e0:4c:68:01:33  *  wlan0\n192.168.0.6  0x1  0x0  00:00:00:00:00:00  *  wlan0';
    expect(parseArpTable(win)).toEqual([{ ip: '192.168.0.1', mac: '50:c7:bf:8a:2c:01' }]);
    expect(parseArpTable(mac)).toEqual([{ ip: '192.168.0.100', mac: 'f0:18:98:4a:11:02', interface: 'en0' }]);
    expect(parseArpTable(proc)).toEqual([{ ip: '192.168.0.5', mac: '00:e0:4c:68:01:33', interface: 'wlan0' }]);
  });
});
