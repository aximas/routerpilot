import { useEffect, useState } from 'react';
import { api, type DeviceHistory, type HistoryDevice, type HistoryOverview } from '../api';
import { TipBody, useTip } from './Tip';
import { formatBytes, formatWhen } from '../format';
import { useI18n } from '../i18n';
import { DeviceIcon } from './DeviceIcon';

const RANGES = [6, 24, 72, 168] as const;
type Range = (typeof RANGES)[number];

interface Props {
  onError: (err: unknown) => void;
}

export function History({ onError }: Props) {
  const { t, lang } = useI18n();
  const [hours, setHours] = useState<Range>(24);
  const [data, setData] = useState<HistoryOverview>();
  const [open, setOpen] = useState<string>();

  useEffect(() => {
    let alive = true;
    const load = () => api.historyDevices(hours).then((d) => alive && setData(d), onError);
    void load();
    const timer = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [hours, onError]);

  const rangeLabels: Record<Range, string> = { 6: t.range6, 24: t.range24, 72: t.range72, 168: t.range168 };
  const name = (mac: string, fallback?: string) => {
    const d = data?.devices?.find((x) => x.mac === mac);
    return d?.name ?? d?.hostname ?? (fallback ? t.deviceOf(fallback) : mac);
  };

  return (
    <section aria-labelledby="history-title" className="history">
      <header className="section-head">
        <h2 id="history-title">{t.historyTitle}</h2>
        <div className="segmented push-right" role="group" aria-label={t.rangeLabel}>
          {RANGES.map((r) => (
            <button key={r} className={r === hours ? 'is-active' : ''} aria-pressed={r === hours} onClick={() => setHours(r)}>
              {rangeLabels[r]}
            </button>
          ))}
        </div>
      </header>
      <p className="muted section-intro">{t.historyIntro}</p>

      {data && !data.enabled && <p className="notice">{t.historyDisabled}</p>}
      {data?.enabled && data.devices?.length === 0 && <p className="muted">{t.historyEmpty}</p>}

      {data?.enabled && !!data.devices?.length && (
        <>
          <ul className="legend" aria-hidden="true">
            <li><i className="cell is-online" /> {t.legendOnline}</li>
            <li><i className="cell is-offline" /> {t.legendOffline}</li>
            <li><i className="cell is-nodata" /> {t.legendNoData}</li>
          </ul>
          <ul className="history-list">
            {data.devices.map((d) => (
              <HistoryRow
                key={d.mac}
                device={d}
                since={data.since ?? 0}
                bucketMs={data.bucketMs ?? 0}
                hours={hours}
                open={open === d.mac}
                onToggle={() => setOpen(open === d.mac ? undefined : d.mac)}
                onError={onError}
              />
            ))}
          </ul>
        </>
      )}

      {data?.enabled && (
        <div className="events">
          <h3>{t.eventsTitle}</h3>
          {data.events?.length ? (
            <ul>
              {data.events.map((e, i) => (
                <li key={`${e.ts}-${e.mac}-${i}`}>
                  <span className="muted">{formatWhen(e.ts, lang)}</span>
                  <span className={`event-kind is-${e.kind}`}>{e.kind === 'joined' ? t.eventJoined : t.eventLeft}</span>
                  <span>{name(e.mac, e.vendor)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">{t.noEvents}</p>
          )}
        </div>
      )}
    </section>
  );
}

function HistoryRow({
  device: d,
  since,
  bucketMs,
  hours,
  open,
  onToggle,
  onError,
}: {
  device: HistoryDevice;
  since: number;
  bucketMs: number;
  hours: number;
  open: boolean;
  onToggle: () => void;
  onError: (err: unknown) => void;
}) {
  const { t, lang } = useI18n();
  const title = d.name || d.hostname || (d.vendor ? t.deviceOf(d.vendor) : t.unknownDevice);
  const tip = useTip();
  const states: Record<string, string> = { online: t.legendOnline, offline: t.legendOffline, nodata: t.legendNoData };

  return (
    <li className={`history-row${open ? ' is-open' : ''}`}>
      <button className="history-head" onClick={onToggle} aria-expanded={open}>
        <DeviceIcon id={d.icon} label={t.iconNames[d.icon]} />
        <span className="history-name">
          <span className="device-title">{title}</span>
          <span className="device-sub">
            {t.onlinePct(d.onlinePct)} · {t.lastSeenAt(formatWhen(d.lastSeen, lang))}
          </span>
        </span>
        <span className="strip" role="img" aria-label={`${title}: ${t.onlinePct(d.onlinePct)}`}>
          {d.cells.map((c, i) => (
            <i key={i} className={`cell is-${c}`} {...tip.bind(<TipBody when={formatWhen(since + i * bucketMs, lang)} value={states[c]!} />)} />
          ))}
        </span>
      </button>
      {tip.tip}
      {open && <Activity mac={d.mac} hours={hours} onError={onError} />}
    </li>
  );
}

function Activity({ mac, hours, onError }: { mac: string; hours: number; onError: (err: unknown) => void }) {
  const { t, lang } = useI18n();
  const [data, setData] = useState<DeviceHistory>();
  const tip = useTip();

  useEffect(() => {
    let alive = true;
    api.deviceHistory(mac, hours).then((d) => alive && setData(d), onError);
    return () => {
      alive = false;
    };
  }, [mac, hours, onError]);

  if (!data) return <div className="activity muted">…</div>;
  // Bytes are the honest measure of "how much did it use"; packets are the fallback for routers without a byte counter.
  const useBytes = data.points.some((p) => p.bytes !== undefined);
  const value = (p: DeviceHistory['points'][number]) => (useBytes ? p.bytes : p.packets);
  const hasData = data.points.some((p) => value(p) !== undefined);
  const total = data.points.reduce((sum, p) => sum + (value(p) ?? 0), 0);
  const label = (n: number) => (useBytes ? formatBytes(n, lang) : n.toLocaleString(lang));
  const max = Math.max(1, ...data.points.map((p) => value(p) ?? 0));
  const first = data.points[0];
  const last = data.points[data.points.length - 1];
  const width = 600;
  const height = 90;
  const barWidth = width / Math.max(1, data.points.length);
  const title = useBytes ? t.usageTitle : t.activityTitle;

  return (
    <div className="activity">
      <h4>
        {title}
        {hasData && useBytes && <span className="muted"> · {t.usageTotal(label(total))}</span>}
      </h4>
      {hasData ? (
        <>
          <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={title}>
            <line x1="0" x2={width} y1={height - 0.5} y2={height - 0.5} className="axis" />
            {data.points.map((p, i) =>
              value(p) ? (
                <rect
                  key={i}
                  x={i * barWidth + 0.5}
                  width={Math.max(1, barWidth - 1)}
                  y={height - (value(p)! / max) * (height - 4)}
                  height={(value(p)! / max) * (height - 4)}
                  className="bar"
                />
              ) : null,
            )}
            {/* Full-height hit areas: a one-pixel bar would be impossible to point at. */}
            {data.points.map((p, i) => (
              <rect
                key={`hit${i}`}
                x={i * barWidth}
                width={barWidth}
                y="0"
                height={height}
                className="hit"
                {...tip.bind(<TipBody when={formatWhen(p.t, lang)} value={value(p) ? label(value(p)!) : t.noActivityCell} />)}
              />
            ))}
          </svg>
          {tip.tip}
          <div className="axis-labels muted">
            <span>{first ? formatWhen(first.t, lang) : ''}</span>
            <span>{last ? formatWhen(last.t, lang) : ''}</span>
          </div>
        </>
      ) : (
        <p className="muted">{t.noActivity}</p>
      )}
    </div>
  );
}
