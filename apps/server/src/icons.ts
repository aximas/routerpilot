/** Device kinds the panel can draw. The UI maps each id to a picture. */
export const DEVICE_ICONS = [
  'phone',
  'tablet',
  'laptop',
  'desktop',
  'tv',
  'speaker',
  'camera',
  'console',
  'printer',
  'vacuum',
  'light',
  'plug',
  'climate',
  'router',
  'watch',
  'other',
] as const;

export type DeviceIcon = (typeof DEVICE_ICONS)[number];

export function isDeviceIcon(value: string): value is DeviceIcon {
  return (DEVICE_ICONS as readonly string[]).includes(value);
}

const RULES: Array<[DeviceIcon, RegExp]> = [
  ['camera', /camera|cam\b|ipc|chuangmi|hikvision|dahua|reolink|wyze|tapo[-_ ]?c|imou|ezviz/i],
  ['vacuum', /sweeper|vacuum|roomba|roborock|dreame|robot|ecovacs|viomi|narwal/i],
  ['speaker', /alice|yandex|станци|echo|alexa|homepod|sonos|google[-_ ]?home|nest[-_ ]?(mini|audio)|speaker|jbl|marshall/i],
  ['tv', /\btv\b|bravia|webos|tizen|roku|chromecast|fire[-_ ]?tv|appletv|apple[-_ ]tv|smart[-_ ]?tv|lg[-_ ]?(tv|electronics)|android[-_ ]?tv|mi[-_ ]?box|shield/i],
  ['console', /playstation|ps[345]\b|xbox|nintendo|switch|steam[-_ ]?deck/i],
  ['printer', /print|epson|canon|brother|hp[-_ ]?(laser|deskjet|officejet)|xerox|kyocera/i],
  ['phone', /iphone|android|galaxy|pixel|redmi|xiaomi|poco|oneplus|huawei|honor|oppo|vivo|realme|phone|телефон/i],
  ['tablet', /ipad|tablet|tab[-_ ]?[a-z0-9]|планшет/i],
  ['watch', /watch|band|fit(bit)?|garmin/i],
  ['laptop', /macbook|laptop|notebook|\bmac\b|thinkpad|ideapad|zenbook|vivobook|surface|ноутбук/i],
  ['desktop', /desktop|\bpc\b|imac|mac[-_ ]?(mini|pro|studio)|workstation|\bdesktop-/i],
  ['climate', /climate|thermostat|heater|floor|warm|теплый|тёплый|conditioner|aircon|daikin|midea|haier/i],
  ['light', /light|lamp|bulb|yeelight|philips[-_ ]?hue|led\b|лампа/i],
  ['plug', /plug|socket|outlet|розетк|tuya|espressif|smart[-_ ]?life/i],
  ['router', /router|\bap\b|access[-_ ]?point|extender|repeater|mesh|tp-?link|keenetic|mikrotik|zyxel/i],
];

/** Best guess from the name the device announces and the maker of its network chip. */
export function guessIcon(hostname?: string, vendor?: string): DeviceIcon {
  const hostHit = hostname ? RULES.find(([, re]) => re.test(hostname)) : undefined;
  if (hostHit) return hostHit[0];
  const vendorHit = vendor ? RULES.find(([, re]) => re.test(vendor)) : undefined;
  return vendorHit?.[0] ?? 'other';
}
