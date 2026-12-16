import { useEffect, useState } from 'react';
import { api, type Band, type WifiAnalysis } from '../api';
import { formatTime } from '../format';
import { useI18n } from '../i18n';
import { Spectrum } from './Spectrum';

interface Props {
  analysis?: WifiAnalysis;
  loading: boolean;
  canSetChannel: boolean;
  onRescan: () => void;
  /** Called after a channel switch, once devices had time to reconnect. */
  onChanged: () => void;
  onError: (err: unknown) => void;
}

export function Air({ analysis, loading, canSetChannel, onRescan, onChanged, onError }: Props) {
  const { t, lang } = useI18n();
  const bands = [...new Set(analysis?.analyses.map((a) => a.band) ?? [])] as Band[];
  const [band, setBand] = useState<Band>('2.4GHz');
  const [confirming, setConfirming] = useState<number | 'auto' | undefined>();
  const [switched, setSwitched] = useState<number | undefined>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (bands.length && !bands.includes(band)) setBand(bands[0]!);
  }, [bands, band]);

  const current = analysis?.analyses.find((a) => a.band === band);
  const report = current?.report;
  const radio = current?.radio;
  const near = (ch: number) =>
    (analysis?.networks ?? []).filter((n) => n.band === band && (band === '2.4GHz' ? Math.abs(n.channel - ch) < 5 : n.channel === ch)).length;

  async function apply(channel: number | 'auto') {
    if (!radio) return;
    setBusy(true);
    try {
      await api.setChannel(radio.id, channel);
      setConfirming(undefined);
      if (channel !== 'auto') setSwitched(channel);
      // Give the router time to restart the radio and phones time to come back.
      setTimeout(() => {
        setSwitched(undefined);
        onChanged();
      }, 8000);
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  const errorText = () => {
    switch (analysis?.error) {
      case undefined:
        return analysis && analysis.networks.length === 0 && !radio ? t.noWifiAdapter : undefined;
      case 'windows-location':
        return t.scanErrorLocation;
      case 'no-scan-tool':
        return t.scanErrorTool;
      case 'unsupported-platform':
        return t.scanErrorPlatform;
      default:
        return t.scanErrorOther(analysis?.error ?? "");
    }
  };

  const hasCurrent = report?.current !== undefined;
  const worthSwitching = report && hasCurrent && report.improvement !== 'none';
  const pinOnly = report && radio?.autoChannel && report.improvement === 'none';

  return (
    <section className="air" aria-labelledby="air-title">
      <header className="air-head">
        <h2 id="air-title">{t.airTitle}</h2>
        {bands.length > 1 && (
          <div className="segmented" role="tablist">
            {bands.map((b) => (
              <button key={b} role="tab" aria-selected={b === band} className={b === band ? 'is-active' : ''} onClick={() => setBand(b)}>
                {b === '5GHz' ? t.band5 : t.band24}
              </button>
            ))}
          </div>
        )}
        <div className="air-scan">
          {analysis && <span className="muted">{t.scannedAt(formatTime(analysis.scannedAt, lang))}</span>}
          <button className="button-quiet" onClick={onRescan} disabled={loading}>
            {loading ? t.scanning : t.rescan}
          </button>
        </div>
      </header>

      {errorText() && <p className="notice">{errorText()}</p>}

      {report && (
        <>
          <div className="air-verdict">
            <div className="numerals">
              {hasCurrent && (
                <div className="numeral">
                  <span className="numeral-label">{t.yourChannel}</span>
                  <span className="numeral-value">{switched ?? report.current}</span>
                  {radio?.autoChannel && <span className="numeral-note">{t.autoChannel}</span>}
                </div>
              )}
              {worthSwitching && !switched && (
                <>
                  <svg className="numeral-arrow" viewBox="0 0 64 24" aria-hidden="true">
                    <path d="M2 12 H58 M48 3 L60 12 L48 21" />
                  </svg>
                  <div className="numeral numeral-best">
                    <span className="numeral-label">{t.betterChannel}</span>
                    <span className="numeral-value">{report.best}</span>
                  </div>
                </>
              )}
              {!hasCurrent && (
                <div className="numeral numeral-best">
                  <span className="numeral-label">{t.bestChannel}</span>
                  <span className="numeral-value">{report.best}</span>
                </div>
              )}
            </div>

            <div className="air-advice">
              {switched ? (
                <p className="advice-main">{t.switched(switched)}</p>
              ) : (
                <>
                  {hasCurrent && <p className="advice-main">{t.neighboursOnChannel(near(report.current!), report.current!)}</p>}
                  <p>
                    {!hasCurrent
                      ? t.manualHint(report.best)
                      : report.improvement === 'big'
                        ? t.bigImprovement(report.best)
                        : report.improvement === 'small'
                          ? t.smallImprovement(report.best)
                          : t.alreadyBest}
                  </p>

                  {canSetChannel && radio && (worthSwitching || pinOnly) && confirming === undefined && (
                    <div className="actions">
                      <button className="button-primary" onClick={() => setConfirming(report.best)}>
                        {radio.autoChannel ? t.pinChannel(report.best) : t.switchTo(report.best)}
                      </button>
                    </div>
                  )}
                  {canSetChannel && radio && !radio.autoChannel && confirming === undefined && (
                    <button className="link" onClick={() => setConfirming('auto')}>
                      {t.backToAuto}
                    </button>
                  )}
                  {confirming !== undefined && (
                    <div className="confirm" role="alertdialog" aria-live="polite">
                      <p>{t.confirmSwitch}</p>
                      <div className="actions">
                        <button className="button-primary" disabled={busy} onClick={() => apply(confirming)}>
                          {t.confirm}
                        </button>
                        <button className="button-quiet" disabled={busy} onClick={() => setConfirming(undefined)}>
                          {t.cancel}
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {analysis && analysis.networks.some((n) => n.band === band) ? (
            <Spectrum
              band={band}
              report={report}
              networks={analysis.networks}
              ours={report.current !== undefined ? { channel: switched ?? report.current, ssid: radio?.ssid } : undefined}
              showBest={!!worthSwitching || !hasCurrent}
            />
          ) : (
            <p className="muted">{t.noNetworksBand}</p>
          )}
        </>
      )}
    </section>
  );
}
