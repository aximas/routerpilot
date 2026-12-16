import { useState } from 'react';
import { api, type Radio } from '../api';
import { bandLabel } from '../format';
import { useI18n } from '../i18n';

interface Props {
  radios?: Radio[];
  canToggle: boolean;
  onChanged: () => void;
  onError: (err: unknown) => void;
}

export function Networks({ radios, canToggle, onChanged, onError }: Props) {
  const { t, lang } = useI18n();
  const [confirmOff, setConfirmOff] = useState<string | undefined>();
  const [busy, setBusy] = useState<string | undefined>();

  if (!radios?.length) return null;

  async function toggle(radio: Radio, enabled: boolean) {
    setBusy(radio.id);
    try {
      await api.setRadioEnabled(radio.id, enabled);
      setConfirmOff(undefined);
      onChanged();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section className="networks" aria-labelledby="networks-title">
      <header className="section-head">
        <h2 id="networks-title">{t.networksTitle}</h2>
      </header>
      <ul className="network-list">
        {radios.map((r) => {
          const band = bandLabel(r.band, lang);
          return (
            <li key={r.id} className="network">
              <div className="network-name">
                <span>{r.guest ? t.guestNetwork(band) : t.mainNetwork(band)}</span>
                <span className="muted">{[r.ssid, r.channel && !r.guest ? t.channelShort(r.channel) : undefined].filter(Boolean).join(', ')}</span>
              </div>
              {confirmOff === r.id ? (
                <div className="confirm-inline">
                  <span>{t.turnOffWarn}</span>
                  <button className="button-danger" disabled={busy === r.id} onClick={() => toggle(r, false)}>
                    {t.turnOff}
                  </button>
                  <button className="button-quiet" onClick={() => setConfirmOff(undefined)}>
                    {t.cancel}
                  </button>
                </div>
              ) : (
                <label className="switch">
                  <input
                    type="checkbox"
                    role="switch"
                    checked={r.enabled}
                    disabled={!canToggle || busy === r.id}
                    onChange={(e) => {
                      if (e.target.checked) void toggle(r, true);
                      else if (r.guest) void toggle(r, false);
                      else setConfirmOff(r.id);
                    }}
                  />
                  <span className="switch-track" aria-hidden="true" />
                  <span className="switch-text">{r.enabled ? t.on : t.off}</span>
                </label>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
