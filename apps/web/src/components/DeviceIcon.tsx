/** Device kinds, in the order the picker shows them. The ids come from the server (apps/server/src/icons.ts). */
export const ICONS: Array<[id: string, glyph: string]> = [
  ['phone', '📱'],
  ['tablet', '📲'],
  ['laptop', '💻'],
  ['desktop', '🖥️'],
  ['tv', '📺'],
  ['speaker', '🔊'],
  ['camera', '📷'],
  ['console', '🎮'],
  ['printer', '🖨️'],
  ['vacuum', '🤖'],
  ['light', '💡'],
  ['plug', '🔌'],
  ['climate', '🌡️'],
  ['router', '📡'],
  ['watch', '⌚'],
  ['other', '❔'],
];

const GLYPHS = new Map(ICONS);

export function DeviceIcon({ id, label }: { id: string; label?: string }) {
  return (
    <span className="device-icon" role="img" aria-label={label ?? id}>
      {GLYPHS.get(id) ?? GLYPHS.get('other')}
    </span>
  );
}
