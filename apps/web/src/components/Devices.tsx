import { useState } from 'react';
import { api, type Device } from '../api';
import { formatBytes, formatRate } from '../format';
import { useI18n } from '../i18n';
import { DeviceIcon, ICONS } from './DeviceIcon';

interface Props {
  devices?: Device[];
  firstRun: boolean;
  /** Show the "enable Traffic Statistics on the router" hint. */
  trafficHint?: boolean;
  onChanged: () => void;
  onError: (err: unknown) => void;
}

export function Devices({ devices, firstRun, trafficHint, onChanged, onError }: Props) {
  const { t } = useI18n();
  const fresh = devices?.filter((d) => !d.trusted) ?? [];
  const fromLan = devices?.some((d) => d.source === 'lan');

  // Named groups first (alphabetical), devices without a group last. No headings if nobody uses groups.
  const groupNames = [...new Set(devices?.map((d) => d.group).filter((g): g is string => !!g))].sort((a, b) => a.localeCompare(b));
  const hasGroups = groupNames.length > 0;
  const groups: Array<[string | undefined, Device[]]> = hasGroups
    ? [...groupNames.map((g): [string | undefined, Device[]] => [g, devices!.filter((d) => d.group === g)]), [undefined, devices!.filter((d) => !d.group)]]
    : [[undefined, devices ?? []]];

  async function trustAll() {
    try {
      await api.trustAll();
      onChanged();
    } catch (err) {
      onError(err);
    }
  }

  return (
    <section className="devices" aria-labelledby="devices-title">
      <header className="section-head">
        <h2 id="devices-title">
          {t.devicesTitle} <span className="count">{devices?.length ?? ''}</span>
        </h2>
        {fresh.length > 0 && <span className="fresh-count">{t.newDevices(fresh.length)}</span>}
        {fresh.length > 1 && (
          <button className="button-quiet push-right" onClick={trustAll}>
            {t.trustAll}
          </button>
        )}
      </header>

      {firstRun && <p className="muted">{t.firstRunNote}</p>}
      {trafficHint && <p className="notice">{t.hintTplinkTraffic}</p>}
      {fromLan && <p className="muted">{t.lanSourceNote}</p>}
      {devices && devices.length === 0 && <p className="muted">{t.noDevices}</p>}

      {groups.filter(([, list]) => list.length > 0).map(([group, list]) => (
        <div key={group ?? ''} className="device-group">
          {hasGroups && <h3 className="group-title">{group ?? t.noGroup}</h3>}
          <ul className="device-list">
            {list.map((d) => (
              <DeviceRow key={d.mac} device={d} groups={groupNames} onChanged={onChanged} onError={onError} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function DeviceRow({ device: d, groups, onChanged, onError }: { device: Device; groups: string[]; onChanged: () => void; onError: (err: unknown) => void }) {
  const { t, lang } = useI18n();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(d.name ?? '');
  const [icon, setIcon] = useState(d.iconGuessed ? '' : d.icon);
  const [group, setGroup] = useState(d.group ?? '');

  const title = d.name || d.hostname || (d.vendor ? t.deviceOf(d.vendor) : t.unknownDevice);
  const subtitle = [d.name && d.hostname !== d.name ? d.hostname : undefined, d.randomizedMac ? t.privateMac : d.vendor]
    .filter(Boolean)
    .join(', ');

  async function save(patch: { name?: string; trusted?: boolean; icon?: string | null; group?: string | null }) {
    try {
      await api.updateDevice(d.mac, patch);
      setEditing(false);
      onChanged();
    } catch (err) {
      onError(err);
    }
  }

  return (
    <li className={`device${d.trusted ? '' : ' is-new'}${editing ? ' is-editing' : ''}`}>
      <div className="device-name">
        {editing ? (
          <form
            className="rename"
            onSubmit={(e) => {
              e.preventDefault();
              void save({ name, trusted: true, icon: icon || null, group: group.trim() || null });
            }}
          >
            <input autoFocus value={name} maxLength={60} placeholder={t.namePlaceholder} onChange={(e) => setName(e.target.value)} aria-label={t.rename} />
            <select value={icon} onChange={(e) => setIcon(e.target.value)} aria-label={t.iconLabel}>
              <option value="">{t.iconAuto}</option>
              {ICONS.map(([id, glyph]) => (
                <option key={id} value={id}>
                  {glyph} {t.iconNames[id]}
                </option>
              ))}
            </select>
            <input
              value={group}
              maxLength={40}
              list={`groups-${d.mac}`}
              placeholder={t.groupPlaceholder}
              onChange={(e) => setGroup(e.target.value)}
              aria-label={t.groupLabel}
            />
            <datalist id={`groups-${d.mac}`}>
              {groups.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
            <button className="button-primary" type="submit">
              {t.save}
            </button>
            <button className="button-quiet" type="button" onClick={() => setEditing(false)}>
              {t.cancel}
            </button>
          </form>
        ) : (
          <>
            <span className="device-title">
              <DeviceIcon id={d.icon} label={t.iconNames[d.icon]} />
              {!d.trusted && <span className="badge-new">{t.newBadge}</span>}
              {title}
            </span>
            <span className="device-sub">{subtitle}</span>
          </>
        )}
      </div>

      <div className="device-conn">
        <span className={`conn conn-${d.connection}`}>{t.conn[d.connection]}</span>
        <span className="device-ip">{d.ip}</span>
      </div>

      <div className="device-traffic">
        {d.downRate === undefined && d.rate !== undefined && (
          <span>
            {formatRate(d.rate, lang)} <span className="muted">{t.speedNow}</span>
          </span>
        )}
        {d.downRate !== undefined && (
          <span>
            {formatRate(d.downRate, lang)} <span className="muted">{t.speedNow}</span>
          </span>
        )}
        {d.totalBytes !== undefined && (
          <span className="muted">
            {formatBytes(d.totalBytes, lang)} {t.total}
          </span>
        )}
      </div>

      {!editing && (
        <div className="device-actions">
          {!d.trusted && (
            <button className="button-primary" onClick={() => save({ trusted: true })}>
              {t.itsMine}
            </button>
          )}
          <button className="button-quiet" onClick={() => setEditing(true)}>
            {t.rename}
          </button>
        </div>
      )}
      <span className="device-mac">{d.mac}</span>
    </li>
  );
}
