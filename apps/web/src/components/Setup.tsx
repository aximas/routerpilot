import { useEffect, useState } from 'react';
import { api, type DriverInfo, type Status } from '../api';
import { useI18n } from '../i18n';

interface Props {
  status: Status;
  onConnected: (status: Status) => void;
  onSkip: () => void;
  describeError: (err: unknown, host?: string) => string;
  /** Why the panel came back to this form (session lost, wrong password...). */
  reason?: string;
}

export function Setup({ status, onConnected, onSkip, describeError, reason }: Props) {
  const { t } = useI18n();
  const [drivers, setDrivers] = useState<DriverInfo[]>([]);
  const [driverId, setDriverId] = useState(status.savedRouter?.driverId ?? '');
  const [host, setHost] = useState(status.savedRouter?.host ?? '');
  const [username, setUsername] = useState(status.savedRouter?.username ?? 'admin');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    api
      .drivers()
      .then((list) => {
        setDrivers(list);
        const first = list[0];
        if (!driverId && first) {
          setDriverId(first.id);
          setHost((h) => h || first.defaultHost);
        }
      })
      .catch((err) => setError(describeError(err)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selected = drivers.find((d) => d.id === driverId);

  // Picking another router model resets the address and login to that model's usual ones,
  // unless the owner already typed something else.
  function pickDriver(id: string) {
    const next = drivers.find((d) => d.id === id);
    if (selected && next) {
      setHost((h) => (h === selected.defaultHost || h === '' ? next.defaultHost : h));
      setUsername((u) => (u === (selected.defaultUsername ?? 'admin') || u === '' ? (next.defaultUsername ?? 'admin') : u));
    }
    setDriverId(id);
  }

  const byVendor = new Map<string, DriverInfo[]>();
  for (const d of drivers) byVendor.set(d.vendor ?? t.otherVendor, [...(byVendor.get(d.vendor ?? t.otherVendor) ?? []), d]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const res = await api.connect({ driverId, host, username, password, remember });
      onConnected(res.status);
    } catch (err) {
      setError(describeError(err, host));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="setup">
      <h1>{t.setupTitle}</h1>
      <p className="lead">{t.setupLead}</p>

      <form onSubmit={submit} className="setup-form">
        <label className="field">
          <span>{t.routerModel}</span>
          <select value={driverId} onChange={(e) => pickDriver(e.target.value)}>
            {[...byVendor.entries()].map(([vendor, list]) => (
              <optgroup key={vendor} label={vendor}>
                {list.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          {selected && selected.testedModels.length > 0 && <small>{t.tested(selected.testedModels.join(', '))}</small>}
        </label>

        <p className="muted">
          {t.notListed}{' '}
          <a href="https://github.com/aximas/routerpilot/issues/new?template=router-request.yml" target="_blank" rel="noreferrer noopener">
            {t.requestRouter}
          </a>
        </p>

        {selected?.maturity === 'experimental' && <p className="notice">{t.experimentalNote}</p>}

        <label className="field">
          <span>{t.routerAddress}</span>
          <input value={host} onChange={(e) => setHost(e.target.value)} inputMode="url" autoComplete="off" required />
          <small>{t.addressHint}</small>
        </label>

        <div className="field-row">
          <label className="field">
            <span>{t.username}</span>
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
          </label>
          <label className="field">
            <span>{t.password}</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </label>
        </div>

        <label className="check">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          <span>{t.remember}</span>
        </label>

        {reason && !error && <p className="notice notice-error" role="alert">{reason}</p>}
        {error && (
          <p className="notice notice-error" role="alert">
            {error}
          </p>
        )}

        <div className="actions">
          <button className="button-primary" type="submit" disabled={busy || !driverId}>
            {busy ? t.connecting : t.connect}
          </button>
          <button className="link" type="button" onClick={onSkip}>
            {t.skipSetup}
          </button>
        </div>
      </form>
    </main>
  );
}
