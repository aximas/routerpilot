import { useEffect, useState } from 'react';
import { api, type Monitoring as MonitoringData, type Outage } from '../api';
import { formatWhen } from '../format';
import { TipBody, useTip } from './Tip';
import { useI18n } from '../i18n';

const RANGES = [1, 6, 24, 168] as const;
type Range = (typeof RANGES)[number];

export function Monitoring({ onError }: { onError: (err: unknown) => void }) {
  const { t, lang } = useI18n();
  const [hours, setHours] = useState<Range>(24);
  const [data, setData] = useState<MonitoringData>();

  useEffect(() => {
    let alive = true;
    const load = () => api.monitoring(hours).then((d) => alive && setData(d), onError);
    void load();
    const timer = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [hours, onError]);

  const labels: Record<Range, string> = { 1: `1 ${lang === 'ru' ? 'час' : 'hour'}`, 6: t.range6, 24: t.range24, 168: t.range168 };

  const span = (o: Outage) => {
    if (o.to === undefined) return t.outageOngoing(formatWhen(o.from, lang));
    return t.outageSpan(formatWhen(o.from, lang), formatWhen(o.to, lang), Math.max(1, Math.round((o.to - o.from) / 60_000)));
  };

  return (
    <section aria-labelledby="monitoring-title" className="monitoring">
      <header className="section-head">
        <h2 id="monitoring-title">{t.monitoringTitle}</h2>
        <div className="segmented push-right" role="group" aria-label={t.rangeLabel}>
          {RANGES.map((r) => (
            <button key={r} className={r === hours ? 'is-active' : ''} aria-pressed={r === hours} onClick={() => setHours(r)}>
              {labels[r]}
            </button>
          ))}
        </div>
      </header>
      <p className="muted section-intro">{t.monitoringIntro}</p>

      {data && !data.enabled && <p className="notice">{t.monitoringDisabled}</p>}
      {data?.enabled && !data.rounds && <p className="muted">{t.monitoringEmpty}</p>}

      {data?.enabled && !!data.rounds && (
        <>
          <div className="stats">
            <div className={`stat ${data.latest?.ok ? 'is-good' : 'is-bad'}`}>
              <span className="stat-label">{t.monNow}</span>
              <span className="stat-value">{data.latest?.ok ? t.monUp : t.monDown}</span>
              {data.latest?.ms !== undefined && <span className="stat-sub">{t.monMs(data.latest.ms)}</span>}
            </div>
            <div className="stat">
              <span className="stat-label">{t.monUptime}</span>
              <span className="stat-value">{data.uptimePct?.toLocaleString(lang)}%</span>
            </div>
            <div className="stat">
              <span className="stat-label">{t.monAvg}</span>
              <span className="stat-value">{data.avgMs !== undefined ? t.monMs(data.avgMs) : '—'}</span>
            </div>
            <div className="stat">
              <span className="stat-label">{t.monP95}</span>
              <span className="stat-value">{data.p95Ms !== undefined ? t.monMs(data.p95Ms) : '—'}</span>
            </div>
          </div>

          <LatencyChart data={data} />

          {data.wanLatest && <p className="muted wan-line">{t.wanLine(data.wanLatest.connected, data.wanLatest.ip)}</p>}

          <div className="outages">
            <h3>{t.outagesTitle}</h3>
            {data.outages?.length ? (
              <ul>
                {[...data.outages].reverse().map((o) => (
                  <li key={o.from}>{span(o)}</li>
                ))}
              </ul>
            ) : (
              <p className="muted">{t.noOutages}</p>
            )}
            {!!data.wanOutages?.length && (
              <>
                <h3>{t.wanOutagesTitle}</h3>
                <ul>
                  {[...data.wanOutages].reverse().map((o) => (
                    <li key={o.from}>{span(o)}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function LatencyChart({ data }: { data: MonitoringData }) {
  const { t, lang } = useI18n();
  const tip = useTip();
  const series = data.series ?? [];
  const width = 600;
  const height = 140;
  const values = series.map((p) => p.ms).filter((v): v is number => v !== undefined);
  // A fixed floor keeps a quiet line from looking like a mountain range.
  const top = Math.max(50, Math.ceil(Math.max(0, ...values) / 10) * 10);
  const step = width / Math.max(1, series.length);
  const x = (i: number) => i * step + step / 2;
  const y = (ms: number) => height - 4 - (ms / top) * (height - 12);

  // Break the line where there is no answer, so an outage is a gap and not a slope.
  const segments: string[] = [];
  let current: string[] = [];
  series.forEach((p, i) => {
    if (p.ms === undefined) {
      if (current.length) segments.push(current.join(' '));
      current = [];
    } else {
      current.push(`${x(i).toFixed(1)},${y(p.ms).toFixed(1)}`);
    }
  });
  if (current.length) segments.push(current.join(' '));

  return (
    <figure className="chart">
      <figcaption>{t.latencyTitle}</figcaption>
      <div className="chart-body">
        <span className="chart-scale muted">{t.monMs(top)}</span>
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={t.latencyTitle}>
          <line x1="0" x2={width} y1={height - 0.5} y2={height - 0.5} className="axis" />
          <line x1="0" x2={width} y1="4" y2="4" className="grid" />
          {series.map((p, i) =>
            p.ok === false ? <rect key={`f${i}`} x={i * step} width={Math.max(1.5, step)} y="0" height={height} className="fail" /> : null,
          )}
          {segments.map((pts, i) =>
            pts.includes(' ') ? <polyline key={i} points={pts} className="line" /> : <circle key={i} cx={pts.split(',')[0]} cy={pts.split(',')[1]} r="2" className="dot" />,
          )}
          {series.map((p, i) => (
            <rect
              key={`hit${i}`}
              x={i * step}
              width={step}
              y="0"
              height={height}
              className="hit"
              {...tip.bind(
                p.ms !== undefined ? (
                  <TipBody when={formatWhen(p.t, lang)} value={t.monMs(p.ms)} />
                ) : (
                  <TipBody when={formatWhen(p.t, lang)} value={p.ok === false ? t.monDown : t.noActivityCell} tone={p.ok === false ? 'bad' : undefined} />
                ),
              )}
            />
          ))}
        </svg>
        {tip.tip}
      </div>
      <div className="axis-labels muted">
        <span>{series[0] ? formatWhen(series[0].t, lang) : ''}</span>
        <span>{series.length ? formatWhen(series[series.length - 1]!.t, lang) : ''}</span>
      </div>
    </figure>
  );
}
