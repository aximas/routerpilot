import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, type Device, type Overview, type Radio, type Status, type WifiAnalysis } from './api';
import { Air } from './components/Air';
import { Devices } from './components/Devices';
import { History } from './components/History';
import { Monitoring } from './components/Monitoring';
import { Networks } from './components/Networks';
import { RouterPanel } from './components/RouterPanel';
import { useTheme } from './theme';
import { Setup } from './components/Setup';
import { useI18n, type Lang } from './i18n';
import { ROUTES, useRoute, type RoutePath } from './router';

const SKIP_KEY = 'routerpilot.skipSetup';

function readSkip(): boolean {
  try {
    return localStorage.getItem(SKIP_KEY) === '1';
  } catch {
    return false;
  }
}

export function App() {
  const { t, lang, setLang } = useI18n();
  const [route, navigate] = useRoute();
  const [theme, toggleTheme] = useTheme();
  const [status, setStatus] = useState<Status>();
  const [skipSetup, setSkipSetup] = useState(readSkip);
  const [overview, setOverview] = useState<Overview>();
  const [devices, setDevices] = useState<Device[]>();
  const [radios, setRadios] = useState<Radio[]>();
  const [analysis, setAnalysis] = useState<WifiAnalysis>();
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string>();
  const [unreachable, setUnreachable] = useState(false);
  const [firstRun, setFirstRun] = useState(false);
  const [signInReason, setSignInReason] = useState<string>();
  const statusRef = useRef<Status | undefined>(undefined);
  const devicesLoaded = useRef(false);

  const describeError = useCallback(
    (err: unknown, host?: string) => {
      if (err instanceof ApiError) {
        if (err.code === 'auth') return t.errAuth;
        if (err.code === 'unreachable') return `${t.errUnreachable(host ?? status?.host ?? '')} [${err.message}]`;
        if (err.code === 'busy') return t.errBusy;
        if (err.code === 'locked') return t.errLocked(err.retryAfterS ?? 0);
        if (err.code === 'router') return t.errRouter(err.message);
        if (err.code === 'offline') return t.errOffline;
        if (err.code === 'timeout') return t.errTimeout;
        if (err.code === 'not-connected') return t.errNotConnected;
        return t.errGeneric(err.message);
      }
      return t.errGeneric(err instanceof Error ? err.message : String(err));
    },
    [t, status?.host],
  );
  const showError = useCallback(
    (err: unknown) => {
      // The server lost the router (restart without a saved password) or the router refused our password:
      // retrying cannot help, so go to the sign-in form and say why.
      if (err instanceof ApiError && (err.code === 'not-connected' || err.code === 'auth') && statusRef.current?.mode === 'router') {
        setStatus((s) => (s ? { ...s, mode: 'none', capabilities: [], driver: undefined, host: undefined } : s));
        setSkipSetup(false);
        setOverview(undefined);
        setRadios(undefined);
        setSignInReason(describeError(err));
        return;
      }
      setUnreachable(err instanceof ApiError && err.code === 'unreachable' && statusRef.current?.mode === 'router');
      setError(describeError(err));
    },
    [describeError],
  );

  statusRef.current = status;
  const connected = status?.mode === 'router' || status?.mode === 'demo';
  // TP-Link reports speed and totals only with "Traffic Statistics" on: say so when no device has them.
  const trafficHint =
    connected &&
    !!status?.driver?.id.startsWith('tplink') &&
    !!devices?.length &&
    devices.every((d) => d.rate === undefined && d.downRate === undefined && d.totalBytes === undefined);
  const can = (c: string) => !!status?.capabilities.includes(c);

  const loadDevices = useCallback(async () => {
    try {
      const list = await api.devices();
      // Everything trusted on the very first load means we just took the baseline.
      if (!devicesLoaded.current && list.length && list.every((d) => d.trusted)) setFirstRun(true);
      devicesLoaded.current = true;
      setDevices(list);
    } catch (err) {
      showError(err);
    }
  }, [showError]);

  const loadRadios = useCallback(async () => {
    if (!connected) return setRadios(undefined);
    try {
      setRadios(await api.radios());
    } catch (err) {
      showError(err);
    }
  }, [connected, showError]);

  const loadAnalysis = useCallback(
    async (refresh = false) => {
      setScanning(true);
      try {
        setAnalysis(await api.analysis(refresh));
      } catch (err) {
        showError(err);
      } finally {
        setScanning(false);
      }
    },
    [showError],
  );

  useEffect(() => {
    api.status().then(setStatus, showError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ready = status && (connected || skipSetup);

  // The router allows a single admin session, so each page loads only its own data.
  useEffect(() => {
    if (ready && connected) api.overview().then(setOverview, showError);
  }, [ready, connected, showError]);

  useEffect(() => {
    if (!ready || route !== '/devices') return;
    setError(undefined);
    void loadDevices();
    const timer = setInterval(() => void loadDevices(), 10_000);
    return () => clearInterval(timer);
  }, [ready, route, loadDevices]);

  useEffect(() => {
    if (!ready || route !== '/wifi') return;
    setError(undefined);
    void loadRadios();
    void loadAnalysis();
  }, [ready, route, loadRadios, loadAnalysis]);

  // /router needs a connected router; without one, show the devices page.
  useEffect(() => {
    if (ready && !connected && route === '/router') navigate('/devices');
  }, [ready, connected, route, navigate]);

  // The saved router does not answer (the computer moved to another network): back to the form with the address editable.
  async function changeAddress() {
    try {
      await api.disconnect(true);
    } catch (err) {
      return setError(describeError(err));
    }
    setStatus((s) => (s ? { ...s, mode: 'none', capabilities: [], driver: undefined, host: undefined } : s));
    setSkipSetup(false);
    setOverview(undefined);
    setRadios(undefined);
    setError(undefined);
    setUnreachable(false);
  }

  const refreshWifi = () => {
    void loadRadios();
    void loadAnalysis(true);
  };

  if (!status) {
    return (
      <div className="boot">
        {error ?? '…'}
        {error && (
          <p>
            <button className="link" onClick={() => location.reload()}>
              {t.retry}
            </button>
          </p>
        )}
      </div>
    );
  }

  const langSwitch = (
    <div className="topbar-tools">
      <button className="theme-toggle" onClick={toggleTheme} aria-label={theme === 'dark' ? t.themeToLight : t.themeToDark} title={theme === 'dark' ? t.themeToLight : t.themeToDark}>
        {theme === 'dark' ? '☀' : '☾'}
      </button>
    <div className="lang" role="group" aria-label="Language">
      {(['ru', 'en'] as Lang[]).map((l) => (
        <button key={l} className={l === lang ? 'is-active' : ''} onClick={() => setLang(l)} aria-pressed={l === lang}>
          {l.toUpperCase()}
        </button>
      ))}
    </div>
    </div>
  );

  if (!ready) {
    return (
      <div className="page">
        <div className="topbar">
          <span className="brand">{t.appName}</span>
          {langSwitch}
        </div>
        <Setup
          status={status}
          describeError={describeError}
          reason={signInReason}
          onConnected={(s) => {
            setSignInReason(undefined);
            devicesLoaded.current = false;
            setStatus(s);
          }}
          onSkip={() => {
            try {
              localStorage.setItem(SKIP_KEY, '1');
            } catch {
              // ignore
            }
            setSkipSetup(true);
          }}
        />
      </div>
    );
  }

  const wan = overview?.wan;

  return (
    <div className="page">
      {status.mode === 'demo' && <div className="demo-banner">{t.demoBanner}</div>}
      <div className="topbar">
        <span className="brand">{t.appName}</span>
        <span className="router-line">
          {connected ? (
            <>
              <span className="router-model">{overview?.info?.model ?? status.driver?.name}</span>
              {wan && <span className={`net-state ${wan.connected ? 'is-on' : 'is-off'}`}>{wan.connected ? t.internetOn : t.internetOff}</span>}
            </>
          ) : (
            <>
              <span className="muted">{t.scanOnly}</span>
              <button
                className="link"
                onClick={() => {
                  try {
                    localStorage.removeItem(SKIP_KEY);
                  } catch {
                    // ignore
                  }
                  setSkipSetup(false);
                }}
              >
                {t.connectRouter}
              </button>
            </>
          )}
        </span>
        {langSwitch}
      </div>

      {error && (
        <p className="notice notice-error page-error" role="alert">
          {error}
          {unreachable && (
            <button className="link" onClick={() => void changeAddress()}>
              {t.changeAddress}
            </button>
          )}
          <button className="link" onClick={() => { setError(undefined); setUnreachable(false); }}>
            ×
          </button>
        </p>
      )}

      <nav className="tabs" aria-label={t.appName}>
        {ROUTES.filter((r) => r !== '/router' || connected).map((r) => (
          <a
            key={r}
            href={r}
            className={r === route ? 'is-active' : ''}
            aria-current={r === route ? 'page' : undefined}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
              e.preventDefault();
              navigate(r);
            }}
          >
            {t.nav[r]}
          </a>
        ))}
      </nav>

      <main>
        {route === '/devices' && <Devices devices={devices} firstRun={firstRun} trafficHint={trafficHint} onChanged={() => void loadDevices()} onError={showError} />}
        {route === '/history' && <History onError={showError} />}
        {route === '/monitoring' && <Monitoring onError={showError} />}
        {route === '/wifi' && (
          <>
            <Air analysis={analysis} loading={scanning} canSetChannel={can('set-channel')} onRescan={() => void loadAnalysis(true)} onChanged={refreshWifi} onError={showError} />
            <Networks radios={radios} canToggle={can('toggle-radio')} onChanged={refreshWifi} onError={showError} />
          </>
        )}
        {route === '/router' && connected && (
          <RouterPanel
            status={status}
            overview={overview}
            onRebooted={() => api.overview().then(setOverview, showError)}
            onDisconnected={() => {
              setStatus({ ...status, mode: 'none', capabilities: [], driver: undefined, host: undefined });
              setSkipSetup(false);
              setOverview(undefined);
              setRadios(undefined);
            }}
            onError={showError}
          />
        )}
      </main>

      <footer className="footer">
        <span>RouterPilot 0.1</span>
        <span>GPL-3.0</span>
      </footer>
    </div>
  );
}
