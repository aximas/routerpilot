import type { Lang } from './i18n';

const UNITS: Record<Lang, string[]> = {
  ru: ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'],
  en: ['B', 'KB', 'MB', 'GB', 'TB'],
};

export function formatBytes(bytes: number | undefined, lang: Lang): string {
  if (bytes === undefined) return '';
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < 4) {
    value /= 1024;
    unit++;
  }
  const digits = value < 10 && unit > 0 ? 1 : 0;
  return `${value.toLocaleString(lang, { maximumFractionDigits: digits, minimumFractionDigits: digits })} ${UNITS[lang][unit]}`;
}

export function formatRate(bytesPerSecond: number | undefined, lang: Lang): string {
  if (bytesPerSecond === undefined) return '';
  return `${formatBytes(bytesPerSecond, lang)}/${lang === 'ru' ? 'с' : 's'}`;
}

export function formatTime(iso: string, lang: Lang): string {
  return new Date(iso).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
}

export function bandLabel(band: '2.4GHz' | '5GHz', lang: Lang): string {
  if (band === '5GHz') return lang === 'ru' ? '5 ГГц' : '5 GHz';
  return lang === 'ru' ? '2,4 ГГц' : '2.4 GHz';
}

export function formatClock(ms: number, lang: Lang): string {
  return new Date(ms).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
}

/** "14:05" for today, "вт 14:05" / "Tue 14:05" for older moments. */
export function formatWhen(ms: number, lang: Lang, now = Date.now()): string {
  const d = new Date(ms);
  const sameDay = d.toDateString() === new Date(now).toDateString();
  return sameDay ? formatClock(ms, lang) : `${d.toLocaleDateString(lang, { weekday: 'short', day: 'numeric', month: 'short' })} ${formatClock(ms, lang)}`;
}
