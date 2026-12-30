import type { RoutePath } from './router';
import { createContext, useContext, useState, type ReactNode } from 'react';

const ru = {
  appName: 'RouterPilot',
  nav: { '/devices': 'Устройства', '/history': 'История', '/monitoring': 'Интернет', '/wifi': 'Wi-Fi', '/router': 'Роутер' } as Record<RoutePath, string>,
  demoBanner: 'Демо-режим: панель работает с эмулятором Archer C50, настоящий роутер не затрагивается.',
  internetOn: 'Интернет есть',
  internetOff: 'Нет интернета',
  scanOnly: 'Только эфир и сеть, без доступа к роутеру',
  connectRouter: 'Подключить роутер',

  airTitle: 'Эфир',
  band24: '2,4 ГГц',
  band5: '5 ГГц',
  rescan: 'Обновить',
  scanning: 'Сканирую…',
  scannedAt: (time: string) => `Обновлено в ${time}`,
  yourChannel: 'Ваш канал',
  autoChannel: 'выбирает роутер',
  betterChannel: 'Лучше',
  bestChannel: 'Лучший канал',
  neighboursOnChannel: (n: number, ch: number) =>
    n === 0 ? `На канале ${ch} и рядом с ним никого нет.` : `На канале ${ch} и рядом с ним ${plural(n, 'соседняя сеть', 'соседние сети', 'соседних сетей')}.`,
  bigImprovement: (best: number) => `Канал ${best} заметно свободнее: меньше помех, стабильнее скорость.`,
  smallImprovement: (best: number) => `Канал ${best} немного свободнее. Переходить не обязательно.`,
  alreadyBest: 'Это лучший канал прямо сейчас. Ничего менять не нужно.',
  manualHint: (best: number) => `Поменяйте канал на ${best} в настройках своего роутера, раздел «Беспроводной режим».`,
  switchTo: (ch: number) => `Перейти на канал ${ch}`,
  pinChannel: (ch: number) => `Закрепить канал ${ch}`,
  confirmSwitch: 'Wi-Fi пропадёт на 5–10 секунд, устройства переподключатся сами.',
  confirm: 'Да, переключить',
  cancel: 'Отмена',
  switched: (ch: number) => `Готово: канал ${ch}. Устройства переподключаются…`,
  backToAuto: 'Вернуть автовыбор',
  noNetworksBand: 'В этом диапазоне соседних сетей не видно.',
  legendOurs: 'ваша сеть',
  legendNeighbours: 'соседи',
  legendBest: 'рекомендуем',
  scanErrorLocation:
    'Windows не даёт сканировать Wi-Fi без доступа к местоположению. Включите его: Параметры → Конфиденциальность → Расположение, затем нажмите «Обновить».',
  scanErrorTool: 'Для сканирования эфира в Linux нужен NetworkManager (команда nmcli).',
  scanErrorOther: (msg: string) => `Не удалось просканировать эфир: ${msg}`,
  scanErrorPlatform: 'Сканирование эфира на этой системе пока не поддерживается.',
  noWifiAdapter: 'Компьютер не видит ни одной Wi-Fi сети. Если он подключён кабелем и без Wi-Fi-адаптера, эфир просканировать не получится.',

  devicesTitle: 'Устройства',
  newDevices: (n: number) => `${n} ${plural(n, 'новое', 'новых', 'новых')}`,
  trustAll: 'Отметить все своими',
  newBadge: 'Новое',
  itsMine: 'Это моё',
  rename: 'Переименовать',
  save: 'Сохранить',
  namePlaceholder: 'Например, телефон мамы',
  unknownDevice: 'Неизвестное устройство',
  deviceOf: (vendor: string) => `Устройство ${vendor}`,
  privateMac: 'Скрытый MAC-адрес (так делают телефоны)',
  conn: {
    wired: 'Кабель',
    'wifi-2.4': 'Wi-Fi 2,4 ГГц',
    'wifi-5': 'Wi-Fi 5 ГГц',
    'guest-2.4': 'Гостевая 2,4 ГГц',
    'guest-5': 'Гостевая 5 ГГц',
    unknown: 'В сети',
  },
  speedNow: 'сейчас',
  total: 'всего',
  firstRunNote: 'Мы запомнили устройства, которые уже в сети. Новые появятся наверху списка.',
  lanSourceNote: 'Список собран сканированием сети с этого компьютера. Подключите роутер, чтобы видеть тип подключения и трафик.',
  noDevices: 'Устройств пока не найдено.',

  networksTitle: 'Сети Wi-Fi',
  mainNetwork: (band: string) => `Основная ${band}`,
  guestNetwork: (band: string) => `Гостевая ${band}`,
  channelShort: (ch: number) => `канал ${ch}`,
  on: 'Включена',
  off: 'Выключена',
  turnOffWarn: 'Если этот компьютер подключён к этой сети, панель потеряет связь с роутером.',
  turnOff: 'Выключить',

  routerTitle: 'Роутер',
  model: 'Модель',
  firmware: 'Прошивка',
  wanIp: 'Внешний IP',
  address: 'Адрес',
  reboot: 'Перезагрузить роутер',
  rebootConfirm: 'Интернет пропадёт примерно на минуту.',
  rebootYes: 'Да, перезагрузить',
  rebooting: 'Роутер перезагружается. Панель переподключится сама.',
  disconnect: 'Отключить роутер / сменить адрес',
  changeAddress: 'Сменить адрес роутера',

  setupTitle: 'Подключите роутер',
  setupLead: 'Панель зайдёт на роутер так же, как вы заходите на его страницу в браузере. Пароль не покидает этот компьютер.',
  routerModel: 'Модель роутера',
  tested: (models: string) => `Проверено на: ${models}`,
  hintTplinkTraffic:
    'Скорость и трафик не видны: на роутере выключена «Статистика трафика». Включите её в админке роутера (Системные инструменты → Статистика трафика), данные появятся после первого интервала.',
  experimentalNote:
    'Драйвер экспериментальный: проверен только на эмуляторе, не на настоящем роутере. Он читает данные (устройства, Wi-Fi, интернет) и умеет перезагружать роутер, но настройки не меняет. Если попробуете, расскажите в issue, как он работает.',
  otherVendor: 'Другие',
  routerAddress: 'Адрес роутера',
  addressHint: 'Обычно 192.168.0.1 или tplinkwifi.net, написано на наклейке снизу.',
  username: 'Логин',
  password: 'Пароль от страницы роутера',
  remember: 'Запомнить пароль на этом компьютере',
  connect: 'Подключить',
  connecting: 'Подключаюсь…',
  skipSetup: 'Пропустить: только эфир и устройства в сети',
  // devices: icons and groups
  iconLabel: 'Тип',
  iconAuto: 'Определить автоматически',
  groupLabel: 'Группа',
  groupPlaceholder: 'Например, Умный дом',
  noGroup: 'Без группы',
  iconNames: {
    phone: 'Телефон',
    tablet: 'Планшет',
    laptop: 'Ноутбук',
    desktop: 'Компьютер',
    tv: 'Телевизор',
    speaker: 'Колонка',
    camera: 'Камера',
    console: 'Приставка',
    printer: 'Принтер',
    vacuum: 'Робот-пылесос',
    light: 'Свет',
    plug: 'Розетка',
    climate: 'Климат',
    router: 'Сетевое',
    watch: 'Часы',
    other: 'Другое',
  } as Record<string, string>,

  // history
  historyTitle: 'История устройств',
  historyIntro: 'Когда каждое устройство было в сети. Данные сохраняются на этом компьютере.',
  historyDisabled: 'История выключена (сервер запущен с --no-history).',
  historyEmpty: 'Пока нет данных. Первые записи появятся через несколько минут после подключения роутера.',
  rangeLabel: 'Период',
  range6: '6 часов',
  range24: 'Сутки',
  range72: '3 дня',
  range168: 'Неделя',
  legendOnline: 'в сети',
  legendOffline: 'не в сети',
  legendNoData: 'нет данных',
  onlinePct: (n: number) => `в сети ${n}%`,
  lastSeenAt: (when: string) => `был в сети: ${when}`,
  activityTitle: 'Активность (пакетов за интервал)',
  usageTitle: 'Трафик (байт за интервал)',
  usageTotal: (amount: string) => `Всего за период: ${amount}`,
  noActivity: 'Роутер не отдаёт счётчики пакетов для этого устройства.',
  eventsTitle: 'Последние события',
  noEvents: 'Событий пока нет.',
  eventJoined: 'подключилось',
  eventLeft: 'отключилось',
  closeDetails: 'Свернуть',

  // monitoring
  monitoringTitle: 'Мониторинг интернета',
  monitoringIntro: 'Раз в минуту этот компьютер открывает соединение с публичными серверами и измеряет задержку.',
  monitoringDisabled: 'Мониторинг выключен (сервер запущен с --no-history).',
  monitoringEmpty: 'Пока нет данных. Первые измерения появятся через минуту.',
  monNow: 'Сейчас',
  monUp: 'Интернет работает',
  monDown: 'Интернета нет',
  monUptime: 'Доступность',
  monAvg: 'Средняя задержка',
  monP95: '95% запросов быстрее',
  monMs: (n: number) => `${n} мс`,
  latencyTitle: 'Задержка',
  outagesTitle: 'Обрывы интернета',
  wanOutagesTitle: 'Обрывы на стороне роутера (WAN)',
  noOutages: 'Обрывов за период не было.',
  outageSpan: (from: string, to: string, mins: number) => `${from} – ${to} (${mins} мин)`,
  outageOngoing: (from: string) => `с ${from}, продолжается`,
  wanLine: (connected: boolean, ip?: string) => `Роутер: ${connected ? 'подключён к провайдеру' : 'нет связи с провайдером'}${ip ? `, ${ip}` : ''}`,

  errAuth: 'Неверный логин или пароль роутера.',
  errUnreachable: (host: string) =>
    `Роутер не отвечает по адресу ${host}. Проверьте, что компьютер подключён к его Wi-Fi или кабелем, и что адрес верный.`,
  errBusy:
    'В роутер уже вошёл другой администратор: он допускает только одну сессию. Закройте страницу роутера в браузере или приложение TP-Link. Если ничего не открыто, сессия освободится сама через несколько минут.',
  errLocked: (seconds: number) =>
    `Роутер временно заблокировал вход из-за неверных паролей${seconds ? ` (примерно ${Math.ceil(seconds / 60)} мин)` : ''}. Подождите и проверьте пароль.`,
  errRouter: (msg: string) => `Роутер ответил ошибкой: ${msg}. Возможно, выбрана не та модель.`,
  errOffline: 'Сервер RouterPilot не запущен. Запустите его командой routerpilot.',
  errTimeout: 'Сервер не ответил за 60 секунд. Роутер, скорее всего, занят: закройте его страницу в браузере и попробуйте снова.',
  errNotConnected: 'Роутер не подключён (после перезапуска пароль не сохраняется без галочки «Запомнить»). Введите пароль заново.',
  retry: 'Повторить',
  reportTitle: 'Отчёт о совместимости',
  reportHelp:
    'Помогает автору доработать драйвер для вашей прошивки. Отчёт собирается здесь и никуда не отправляется: адреса, имена, названия сетей и пароли в нём заменены, а у MAC-адресов остаётся только производитель. Прочитайте его и, если хотите помочь, вставьте в новое обращение (Issue) в репозитории проекта.',
  reportBuild: 'Собрать отчёт',
  reportBuilding: 'Опрашиваю роутер…',
  reportCopy: 'Скопировать',
  reportCopied: 'Скопировано',
  reportDownload: 'Скачать .md',
  noActivityCell: 'нет данных',
  themeToDark: 'Тёмная тема',
  themeToLight: 'Светлая тема',
  errGeneric: (msg: string) => `Что-то пошло не так: ${msg}`,
};

type Dict = typeof ru;

const en: Dict = {
  appName: 'RouterPilot',
  nav: { '/devices': 'Devices', '/history': 'History', '/monitoring': 'Internet', '/wifi': 'Wi-Fi', '/router': 'Router' },
  demoBanner: 'Demo mode: the panel talks to an emulated Archer C50; no real router is touched.',
  internetOn: 'Online',
  internetOff: 'No internet',
  scanOnly: 'Air and network scan only, no router access',
  connectRouter: 'Connect router',

  airTitle: 'Air',
  band24: '2.4 GHz',
  band5: '5 GHz',
  rescan: 'Rescan',
  scanning: 'Scanning…',
  scannedAt: (time) => `Updated at ${time}`,
  yourChannel: 'Your channel',
  autoChannel: 'picked by the router',
  betterChannel: 'Better',
  bestChannel: 'Best channel',
  neighboursOnChannel: (n, ch) => (n === 0 ? `Nobody else is near channel ${ch}.` : `${n} neighbour network${n === 1 ? '' : 's'} near channel ${ch}.`),
  bigImprovement: (best) => `Channel ${best} is much quieter: less interference, steadier speed.`,
  smallImprovement: (best) => `Channel ${best} is slightly quieter. Switching is optional.`,
  alreadyBest: 'This is the best channel right now. Nothing to change.',
  manualHint: (best) => `Set channel ${best} in your router settings, under "Wireless".`,
  switchTo: (ch) => `Switch to channel ${ch}`,
  pinChannel: (ch) => `Pin channel ${ch}`,
  confirmSwitch: 'Wi-Fi will drop for 5–10 seconds; devices reconnect on their own.',
  confirm: 'Yes, switch',
  cancel: 'Cancel',
  switched: (ch) => `Done: channel ${ch}. Devices are reconnecting…`,
  backToAuto: 'Back to automatic',
  noNetworksBand: 'No neighbour networks on this band.',
  legendOurs: 'your network',
  legendNeighbours: 'neighbours',
  legendBest: 'recommended',
  scanErrorLocation: 'Windows blocks Wi-Fi scans without location access. Turn it on in Settings → Privacy → Location, then press Rescan.',
  scanErrorTool: 'Scanning on Linux needs NetworkManager (the nmcli command).',
  scanErrorOther: (msg) => `Could not scan the air: ${msg}`,
  scanErrorPlatform: 'Air scanning is not supported on this system yet.',
  noWifiAdapter: 'This computer sees no Wi-Fi networks. A computer on a cable without a Wi-Fi adapter cannot scan the air.',

  devicesTitle: 'Devices',
  newDevices: (n) => `${n} new`,
  trustAll: 'Mark all as mine',
  newBadge: 'New',
  itsMine: "It's mine",
  rename: 'Rename',
  save: 'Save',
  namePlaceholder: "e.g. Mom's phone",
  unknownDevice: 'Unknown device',
  deviceOf: (vendor) => `${vendor} device`,
  privateMac: 'Private MAC address (phones do this)',
  conn: {
    wired: 'Cable',
    'wifi-2.4': 'Wi-Fi 2.4 GHz',
    'wifi-5': 'Wi-Fi 5 GHz',
    'guest-2.4': 'Guest 2.4 GHz',
    'guest-5': 'Guest 5 GHz',
    unknown: 'On the network',
  },
  speedNow: 'now',
  total: 'total',
  firstRunNote: 'We remembered the devices already online. New ones will show up at the top.',
  lanSourceNote: 'Found by scanning the network from this computer. Connect the router to see connection type and traffic.',
  noDevices: 'No devices found yet.',

  networksTitle: 'Wi-Fi networks',
  mainNetwork: (band) => `Main ${band}`,
  guestNetwork: (band) => `Guest ${band}`,
  channelShort: (ch) => `channel ${ch}`,
  on: 'On',
  off: 'Off',
  turnOffWarn: 'If this computer is on this network, the panel will lose the router.',
  turnOff: 'Turn off',

  routerTitle: 'Router',
  model: 'Model',
  firmware: 'Firmware',
  wanIp: 'Public IP',
  address: 'Address',
  reboot: 'Reboot router',
  rebootConfirm: 'Internet will be down for about a minute.',
  rebootYes: 'Yes, reboot',
  rebooting: 'The router is rebooting. The panel will reconnect by itself.',
  disconnect: 'Disconnect router / change address',
  changeAddress: 'Change router address',

  setupTitle: 'Connect your router',
  setupLead: 'The panel signs in to the router the same way you do in the browser. Your password never leaves this computer.',
  routerModel: 'Router model',
  tested: (models) => `Tested on: ${models}`,
  hintTplinkTraffic:
    'Speed and traffic are not shown: Traffic Statistics is off on the router. Turn it on in the router admin page (System Tools → Traffic Statistics); data appears after the first interval.',
  experimentalNote:
    'Experimental driver: verified against an emulator only, not on a real router. It reads data (devices, Wi-Fi, internet) and can reboot the router, but never changes settings. If you try it, please tell us in an issue how it works.',
  otherVendor: 'Other',
  routerAddress: 'Router address',
  addressHint: 'Usually 192.168.0.1 or tplinkwifi.net, printed on the label underneath.',
  username: 'Username',
  password: 'Router page password',
  remember: 'Remember the password on this computer',
  connect: 'Connect',
  connecting: 'Connecting…',
  skipSetup: 'Skip: air and network scan only',
  // devices: icons and groups
  iconLabel: 'Type',
  iconAuto: 'Detect automatically',
  groupLabel: 'Group',
  groupPlaceholder: 'e.g. Smart home',
  noGroup: 'No group',
  iconNames: {
    phone: 'Phone',
    tablet: 'Tablet',
    laptop: 'Laptop',
    desktop: 'Computer',
    tv: 'TV',
    speaker: 'Speaker',
    camera: 'Camera',
    console: 'Console',
    printer: 'Printer',
    vacuum: 'Robot vacuum',
    light: 'Light',
    plug: 'Plug',
    climate: 'Climate',
    router: 'Network gear',
    watch: 'Watch',
    other: 'Other',
  } as Record<string, string>,

  // history
  historyTitle: 'Device history',
  historyIntro: 'When each device was on the network. Data is stored on this computer.',
  historyDisabled: 'History is off (the server was started with --no-history).',
  historyEmpty: 'No data yet. The first records appear a few minutes after the router is connected.',
  rangeLabel: 'Period',
  range6: '6 hours',
  range24: 'Day',
  range72: '3 days',
  range168: 'Week',
  legendOnline: 'online',
  legendOffline: 'offline',
  legendNoData: 'no data',
  onlinePct: (n) => `online ${n}%`,
  lastSeenAt: (when) => `last seen: ${when}`,
  activityTitle: 'Activity (packets per interval)',
  usageTitle: 'Traffic (bytes per interval)',
  usageTotal: (amount) => `Total in this period: ${amount}`,
  noActivity: 'The router does not report packet counters for this device.',
  eventsTitle: 'Recent events',
  noEvents: 'No events yet.',
  eventJoined: 'joined',
  eventLeft: 'left',
  closeDetails: 'Collapse',

  // monitoring
  monitoringTitle: 'Internet monitoring',
  monitoringIntro: 'Once a minute this computer opens a connection to public servers and measures the delay.',
  monitoringDisabled: 'Monitoring is off (the server was started with --no-history).',
  monitoringEmpty: 'No data yet. The first measurements appear in a minute.',
  monNow: 'Now',
  monUp: 'Internet is up',
  monDown: 'No internet',
  monUptime: 'Availability',
  monAvg: 'Average delay',
  monP95: '95% of requests faster than',
  monMs: (n) => `${n} ms`,
  latencyTitle: 'Delay',
  outagesTitle: 'Internet outages',
  wanOutagesTitle: 'Router-side (WAN) outages',
  noOutages: 'No outages in this period.',
  outageSpan: (from, to, mins) => `${from} – ${to} (${mins} min)`,
  outageOngoing: (from) => `since ${from}, still going`,
  wanLine: (connected, ip) => `Router: ${connected ? 'connected to the provider' : 'no link to the provider'}${ip ? `, ${ip}` : ''}`,

  errAuth: 'Wrong router username or password.',
  errUnreachable: (host) => `No answer from the router at ${host}. Check that this computer is on its Wi-Fi or cable and the address is right.`,
  errBusy:
    'Another administrator is already logged in to the router: it allows only one session at a time. Close the router page in your browser or the TP-Link app. If nothing is open, the session frees itself in a few minutes.',
  errLocked: (seconds) =>
    `The router temporarily blocked logins after wrong passwords${seconds ? ` (about ${Math.ceil(seconds / 60)} min)` : ''}. Wait, then check the password.`,
  errRouter: (msg) => `The router returned an error: ${msg}. The wrong model may be selected.`,
  errOffline: 'The RouterPilot server is not running. Start it with the routerpilot command.',
  errTimeout: 'The server did not answer in 60 seconds. The router is probably busy: close its page in the browser and try again.',
  errNotConnected: 'No router is connected (a password is not kept after a restart unless "Remember" is ticked). Sign in again.',
  retry: 'Retry',
  reportTitle: 'Compatibility report',
  reportHelp:
    'Helps the author fix the driver for your firmware. The report is built here and sent nowhere: addresses, names, network names and passwords are replaced, and a MAC address keeps only its maker. Read it, and if you want to help, paste it into a new issue in the project repository.',
  reportBuild: 'Build report',
  reportBuilding: 'Asking the router…',
  reportCopy: 'Copy',
  reportCopied: 'Copied',
  reportDownload: 'Download .md',
  noActivityCell: 'no data',
  themeToDark: 'Dark theme',
  themeToLight: 'Light theme',
  errGeneric: (msg) => `Something went wrong: ${msg}`,
};

function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} ${one}`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} ${few}`;
  return `${n} ${many}`;
}

export type Lang = 'ru' | 'en';
const dicts: Record<Lang, Dict> = { ru, en };

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem('routerpilot.lang');
    if (saved === 'ru' || saved === 'en') return saved;
  } catch {
    // storage can be unavailable; fall back to the browser language
  }
  return navigator.language.startsWith('en') ? 'en' : 'ru';
}

const I18nContext = createContext<{ t: Dict; lang: Lang; setLang: (l: Lang) => void }>({ t: ru, lang: 'ru', setLang: () => undefined });

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const setLang = (l: Lang) => {
    setLangState(l);
    document.documentElement.lang = l;
    try {
      localStorage.setItem('routerpilot.lang', l);
    } catch {
      // ignore
    }
  };
  return <I18nContext.Provider value={{ t: dicts[lang], lang, setLang }}>{children}</I18nContext.Provider>;
}

export const useI18n = () => useContext(I18nContext);
