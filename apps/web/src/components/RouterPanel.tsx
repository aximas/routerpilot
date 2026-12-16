import { useState } from 'react';
import { api, type Overview, type Status } from '../api';
import { useI18n } from '../i18n';

interface Props {
  status: Status;
  overview?: Overview;
  onRebooted: () => void;
  onDisconnected: () => void;
  onError: (err: unknown) => void;
}

export function RouterPanel({ status, overview, onRebooted, onDisconnected, onError }: Props) {
  const { t } = useI18n();
  const [confirm, setConfirm] = useState(false);
  const [rebooting, setRebooting] = useState(false);
  const [report, setReport] = useState<string>();
  const [building, setBuilding] = useState(false);
  const [copied, setCopied] = useState(false);

  async function reboot() {
    setRebooting(true);
    setConfirm(false);
    try {
      await api.reboot();
      setTimeout(() => {
        setRebooting(false);
        onRebooted();
      }, 70_000);
    } catch (err) {
      setRebooting(false);
      onError(err);
    }
  }

  async function buildReport() {
    setBuilding(true);
    setCopied(false);
    try {
      setReport((await api.report()).text);
    } catch (err) {
      onError(err);
    } finally {
      setBuilding(false);
    }
  }

  async function copyReport() {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
    } catch {
      // Clipboard needs a secure context; the text stays selectable in the box.
    }
  }

  function downloadReport() {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([report], { type: 'text/markdown' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'routerpilot-report.md';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function disconnect() {
    try {
      await api.disconnect(true);
      onDisconnected();
    } catch (err) {
      onError(err);
    }
  }

  const info = overview?.info;
  const rows: [string, string | undefined][] = [
    [t.model, info ? [info.vendor, info.model].join(' ') : undefined],
    [t.firmware, info?.firmwareVersion],
    [t.wanIp, overview?.wan?.ip],
    [t.address, status.host],
  ];

  return (
    <section className="router" aria-labelledby="router-title">
      <header className="section-head">
        <h2 id="router-title">{t.routerTitle}</h2>
      </header>
      <dl className="facts">
        {rows
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>

      {rebooting ? (
        <p className="notice">{t.rebooting}</p>
      ) : (
        <div className="router-actions">
          {status.capabilities.includes('reboot') &&
            (confirm ? (
              <div className="confirm-inline">
                <span>{t.rebootConfirm}</span>
                <button className="button-danger" onClick={reboot}>
                  {t.rebootYes}
                </button>
                <button className="button-quiet" onClick={() => setConfirm(false)}>
                  {t.cancel}
                </button>
              </div>
            ) : (
              <button className="button-danger-quiet" onClick={() => setConfirm(true)}>
                {t.reboot}
              </button>
            ))}
          {status.mode === 'router' && (
            <button className="link" onClick={disconnect}>
              {t.disconnect}
            </button>
          )}
        </div>
      )}

      {status.capabilities.includes('raw') && (
        <div className="report">
          <h3>{t.reportTitle}</h3>
          <p className="muted">{t.reportHelp}</p>
          <button className="button-quiet" onClick={buildReport} disabled={building}>
            {building ? t.reportBuilding : t.reportBuild}
          </button>
          {report && (
            <>
              <textarea className="report-text" readOnly value={report} rows={14} onFocus={(e) => e.currentTarget.select()} />
              <div className="router-actions">
                <button className="button-primary" onClick={copyReport}>
                  {copied ? t.reportCopied : t.reportCopy}
                </button>
                <button className="button-quiet" onClick={downloadReport}>
                  {t.reportDownload}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
