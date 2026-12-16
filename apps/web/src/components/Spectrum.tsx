import type { Band, ChannelReport, ScannedNetwork } from '../api';
import { useI18n } from '../i18n';

interface Props {
  band: Band;
  report: ChannelReport;
  networks: ScannedNetwork[];
  ours?: { channel: number; ssid?: string };
  showBest: boolean;
}

const W = 960;
const H = 280;
const M = { left: 48, right: 16, top: 18, bottom: 44 };
const DBM_TOP = -30;
const DBM_BOTTOM = -100;

/**
 * Draws the air the way Wi-Fi analyzers do: every network is a hump over the
 * channels it occupies, as tall as its signal is strong.
 */
export function Spectrum({ band, report, networks, ours, showBest }: Props) {
  const { t } = useI18n();
  const channels = report.scores.map((s) => s.channel);
  const is24 = band === '2.4GHz';

  // 2.4 GHz: real frequency spacing, a 20 MHz network covers ±2 channels.
  // 5 GHz: one slot per 20 MHz channel, gaps between groups collapse.
  const pos = (ch: number) => (is24 ? ch : channels.indexOf(ch));
  const domain: [number, number] = is24 ? [-1.2, 15.2] : [-1, channels.length];
  const halfWidth = is24 ? 2 : 0.9;

  const x = (p: number) => M.left + ((p - domain[0]) / (domain[1] - domain[0])) * (W - M.left - M.right);
  const y = (dbm: number) => {
    const clamped = Math.max(DBM_BOTTOM, Math.min(DBM_TOP, dbm));
    return M.top + ((DBM_TOP - clamped) / (DBM_TOP - DBM_BOTTOM)) * (H - M.top - M.bottom);
  };
  const base = y(DBM_BOTTOM);

  const hump = (channel: number, dbm: number) => {
    const c = pos(channel);
    const x0 = x(c - halfWidth);
    const x1 = x(c + halfWidth);
    const xc = x(c);
    const top = y(dbm);
    const k = (xc - x0) * 0.45;
    return `M${x0},${base} C${x0 + k},${base} ${xc - k * 0.7},${top} ${xc},${top} S${x1 - k},${base} ${x1},${base}`;
  };

  const visible = networks.filter((n) => n.band === band && channels.includes(n.channel));
  const bestX = x(pos(report.best));

  // Label the strongest networks, skipping any label that would collide with one already placed.
  const placed: { x: number; y: number; w: number }[] = [];
  if (ours?.ssid && channels.includes(ours.channel)) placed.push({ x: x(pos(ours.channel)), y: y(-36) - 8, w: ours.ssid.length * 7 });
  const labels: { n: ScannedNetwork; x: number; y: number }[] = [];
  for (const n of [...visible].sort((a, b) => b.signalDbm - a.signalDbm)) {
    if (labels.length >= 5) break;
    const lx = x(pos(n.channel));
    const ly = y(n.signalDbm) - 7;
    const w = Math.max(3, n.ssid.length) * 7;
    const hit = placed.some((p) => Math.abs(p.y - ly) < 16 && Math.abs(p.x - lx) < (p.w + w) / 2 + 8);
    if (hit) continue;
    placed.push({ x: lx, y: ly, w });
    labels.push({ n, x: lx, y: ly });
  }

  return (
    <figure className="spectrum">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${t.airTitle} ${band}`}>
        {showBest && (
          <rect className="spectrum-best" x={bestX - (x(halfWidth) - x(0)) * 0.55} y={M.top} width={(x(halfWidth) - x(0)) * 1.1} height={base - M.top} />
        )}

        {[-40, -60, -80].map((d) => (
          <g key={d}>
            <line className="spectrum-grid" x1={M.left} x2={W - M.right} y1={y(d)} y2={y(d)} />
            <text className="spectrum-dbm" x={M.left - 8} y={y(d) + 4} textAnchor="end">
              {d}
            </text>
          </g>
        ))}
        <text className="spectrum-dbm" x={M.left - 8} y={M.top + 4} textAnchor="end">
          dBm
        </text>

        {visible.map((n, i) => (
          <path key={`${n.bssid ?? n.ssid}-${i}`} className="spectrum-neighbour" d={hump(n.channel, n.signalDbm)} />
        ))}

        {ours && channels.includes(ours.channel) && <path className="spectrum-ours" d={hump(ours.channel, -36)} />}

        {labels.map(({ n, x: lx, y: ly }, i) => (
          <text key={`l-${i}`} className="spectrum-ssid" x={lx} y={ly} textAnchor="middle">
            {n.ssid || '•••'}
          </text>
        ))}
        {ours?.ssid && channels.includes(ours.channel) && (
          <text className="spectrum-ssid spectrum-ssid-ours" x={x(pos(ours.channel))} y={y(-36) - 8} textAnchor="middle">
            {ours.ssid}
          </text>
        )}

        <line className="spectrum-axis" x1={M.left} x2={W - M.right} y1={base} y2={base} />
        {report.scores.map((s) => (
          <text
            key={s.channel}
            className={`spectrum-ch${s.candidate ? ' is-candidate' : ''}${showBest && s.channel === report.best ? ' is-best' : ''}`}
            x={x(pos(s.channel))}
            y={base + 22}
            textAnchor="middle"
          >
            {s.channel}
          </text>
        ))}
      </svg>
      <figcaption className="spectrum-legend">
        <span className="legend-ours">{t.legendOurs}</span>
        <span className="legend-neighbours">{t.legendNeighbours}</span>
        {showBest && <span className="legend-best">{t.legendBest}</span>}
      </figcaption>
    </figure>
  );
}
