import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Laptop,
  LoaderCircle,
  MonitorCog,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Wifi
} from 'lucide-react';
import { KioskReadinessReport } from './KioskReadinessReport';
import { useTeacherFeedback } from './teacher/TeacherFeedbackContext';

const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

type Device = {
  id: string;
  institution_id: string | null;
  device_name: string;
  operating_system: string;
  status: string;
  last_seen_at: string | null;
  enrolled_at: string;
  session_id: string | null;
  session_status: string | null;
  lease_expires_at: string | null;
  attempt_id: string | null;
};

type Institution = { id: string; name: string };

const editions = [
  { edition: 'Windows 11 Pro', support: 'Assigned Access', level: 'Limited' },
  { edition: 'Windows 11 Pro Education', support: 'Assigned Access', level: 'Limited' },
  { edition: 'Windows 11 Education / Enterprise', support: 'Assigned Access + Keyboard Filter', level: 'Pilot' },
  { edition: 'Windows 10 Pro / Pro Education', support: 'Assigned Access', level: 'Legacy' },
  { edition: 'Windows 10 Education / Enterprise', support: 'Assigned Access + Keyboard Filter', level: 'Legacy' },
  { edition: 'Windows Home', support: 'Not supported', level: 'Unsupported' }
];

async function api(path: string, token: string, body?: unknown) {
  const response = await fetch(`${API}/api/kiosk${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || data.error || 'Kiosk request failed.');
  }
  return data;
}

function timeAgo(value: string | null) {
  if (!value) return 'Never';
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  return `${Math.floor(seconds / 3600)}h ago`;
}

export function KioskManagementPanel({ accessToken }: { accessToken: string }) {
  const { confirm, notify } = useTeacherFeedback();
  const [devices, setDevices] = useState<Device[]>([]);
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [institutionId, setInstitutionId] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [enrollmentToken, setEnrollmentToken] = useState('');
  const [expires, setExpires] = useState(0);
  const [releasing, setReleasing] = useState('');

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      else setRefreshing(true);
      setError('');
      try {
        const data = await api('/devices', accessToken);
        setDevices(data.devices || []);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not load devices.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [accessToken]
  );

  useEffect(() => {
    void load();
    void api('/institutions', accessToken)
      .then((data) => {
        const rows = (data.institutions || []) as Institution[];
        setInstitutions(rows);
        if (rows.length) setInstitutionId(rows[0].id);
      })
      .catch((e) =>
        setError(e instanceof Error ? e.message : 'Could not load institutions.')
      );
    const timer = window.setInterval(() => void load(true), 15000);
    return () => window.clearInterval(timer);
  }, [load, accessToken]);

  async function createToken() {
    setCreating(true);
    setError('');
    setNotice('');
    setEnrollmentToken('');
    try {
      if (!institutionId) throw new Error('Select an institution.');
      const data = await api('/enrollment-tokens', accessToken, {
        institutionId,
        ttlMinutes: 20
      });
      setEnrollmentToken(data.token);
      setExpires(data.expiresInMinutes);
      setNotice('Enrollment token created.');
      notify('Enrollment token created', 'success');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not create token.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setCreating(false);
    }
  }

  async function release(device: Device) {
    const ok = await confirm({
      title: `Release kiosk on ${device.device_name}?`,
      confirmLabel: 'Release',
      cancelLabel: 'Cancel',
      tone: 'danger'
    });
    if (!ok) return;
    setReleasing(device.id);
    setError('');
    setNotice('');
    try {
      const data = await api(`/devices/${device.id}/release`, accessToken, {});
      const msg = data.message || 'Release requested.';
      setNotice(msg);
      notify(msg, 'info');
      await load(true);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Release failed.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setReleasing('');
    }
  }

  const online = devices.filter(
    (d) =>
      d.status === 'online' &&
      d.last_seen_at &&
      Date.now() - new Date(d.last_seen_at).getTime() < 45000
  ).length;
  const active = devices.filter((d) =>
    ['active', 'arming', 'release_requested'].includes(d.session_status || '')
  ).length;

  return (
    <section className="kiosk-shell">
      <div className="kiosk-head">
        <div className="kiosk-brand">
          <span className="kiosk-mark">
            <MonitorCog size={20} />
          </span>
          <h2>Windows Kiosk</h2>
        </div>
        <div className="kiosk-enroll-actions">
          <select
            aria-label="Institution"
            value={institutionId}
            onChange={(e) => setInstitutionId(e.target.value)}
            disabled={!institutions.length || creating}
          >
            <option value="">Select institution</option>
            {institutions.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
          <button
            className="kiosk-btn"
            onClick={() => void createToken()}
            disabled={creating || !institutionId}
          >
            <Plus size={15} />
            {creating ? 'Creating…' : 'Enroll device'}
          </button>
        </div>
      </div>

      <div className="kiosk-stats">
        <div className="kiosk-stat">
          <div className="kiosk-stat-top">
            Devices
            <span className="kiosk-stat-icon"><Laptop size={16} /></span>
          </div>
          <strong>{devices.length}</strong>
        </div>
        <div className="kiosk-stat">
          <div className="kiosk-stat-top">
            Online
            <span className="kiosk-stat-icon"><Wifi size={16} /></span>
          </div>
          <strong>{online}</strong>
        </div>
        <div className="kiosk-stat">
          <div className="kiosk-stat-top">
            Active sessions
            <span className="kiosk-stat-icon"><ShieldCheck size={16} /></span>
          </div>
          <strong>{active}</strong>
        </div>
      </div>

      {error && (
        <div className="kiosk-notice error">
          <AlertTriangle size={16} />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="kiosk-notice info">
          <CheckCircle2 size={16} />
          <span>{notice}</span>
        </div>
      )}
      {enrollmentToken && (
        <div className="kiosk-token">
          <small>Expires in {expires} min</small>
          <code>{enrollmentToken}</code>
          <div className="kiosk-token-row">
            <span>Shown once</span>
            <button
              className="kiosk-btn secondary"
              onClick={() => {
                void navigator.clipboard?.writeText(enrollmentToken);
                notify('Token copied', 'info');
              }}
            >
              <Copy size={14} /> Copy
            </button>
          </div>
        </div>
      )}

      <div className="kiosk-section">
        <div className="kiosk-section-head">
          <h3>Downloads</h3>
        </div>
        <div className="kiosk-device-grid">
          <article className="kiosk-device">
            <div className="kiosk-device-top">
              <span className="kiosk-device-icon"><MonitorCog size={18} /></span>
              <div className="kiosk-device-title">
                <b>ExamGuard Setup</b>
                <small>EXE · v1.0.0</small>
              </div>
            </div>
            <a
              className="kiosk-btn"
              href="https://github.com/senid-221/ExamGuard/releases/latest/download/ExamGuard_Setup.exe"
            >
              <Laptop size={15} /> Download EXE
            </a>
          </article>
          <article className="kiosk-device">
            <div className="kiosk-device-top">
              <span className="kiosk-device-icon"><ShieldCheck size={18} /></span>
              <div className="kiosk-device-title">
                <b>Preflight Check</b>
                <small>PowerShell (.ps1)</small>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <a
                className="kiosk-btn secondary"
                href="/downloads/examguard-kiosk/ExamGuard-Kiosk-Preflight.ps1"
                download
              >
                <Activity size={14} /> Preflight (.ps1)
              </a>
              <a
                className="kiosk-btn secondary"
                href="/downloads/examguard-kiosk/README.md"
                download
              >
                Guide
              </a>
            </div>
          </article>
        </div>
      </div>

      <KioskReadinessReport />

      <div className="kiosk-section">
        <div className="kiosk-section-head">
          <h3>Devices</h3>
          <button
            className="kiosk-btn secondary"
            onClick={() => void load(true)}
            disabled={refreshing}
          >
            <RefreshCw size={14} className={refreshing ? 'kiosk-spin' : ''} />
            Refresh
          </button>
        </div>
        {loading ? (
          <div className="kiosk-device-grid">
            <div className="kiosk-skeleton" />
            <div className="kiosk-skeleton" />
          </div>
        ) : devices.length === 0 ? (
          <div className="kiosk-empty">
            <Laptop size={26} />
            <b>No devices enrolled</b>
          </div>
        ) : (
          <div className="kiosk-device-grid">
            {devices.map((device) => {
              const isOnline =
                device.status === 'online' &&
                device.last_seen_at &&
                Date.now() - new Date(device.last_seen_at).getTime() < 45000;
              const hasSession = ['active', 'arming', 'release_requested'].includes(
                device.session_status || ''
              );
              return (
                <article className="kiosk-device" key={device.id}>
                  <div className="kiosk-device-top">
                    <span className="kiosk-device-icon"><Laptop size={18} /></span>
                    <div className="kiosk-device-title">
                      <b>{device.device_name}</b>
                      <small>
                        {institutions.find((i) => i.id === device.institution_id)?.name || '—'} ·{' '}
                        {device.operating_system || 'Windows'}
                      </small>
                    </div>
                    <span className={'kiosk-status-text ' + (isOnline ? 'online' : 'offline')}>
                      {isOnline ? 'Online' : 'Offline'}
                    </span>
                  </div>
                  <div className="kiosk-device-meta">
                    <span>ID<b>{device.id.slice(0, 8)}</b></span>
                    <span>Last seen<b>{timeAgo(device.last_seen_at)}</b></span>
                    <span>Session<b>{device.session_status || 'Idle'}</b></span>
                    <span>
                      Lease
                      <b>
                        {device.lease_expires_at
                          ? new Date(device.lease_expires_at).toLocaleString()
                          : '—'}
                      </b>
                    </span>
                  </div>
                  {hasSession && (
                    <div className="kiosk-device-actions">
                      <button
                        className="kiosk-btn danger"
                        disabled={releasing === device.id}
                        onClick={() => void release(device)}
                      >
                        {releasing === device.id ? (
                          <LoaderCircle size={14} className="kiosk-spin" />
                        ) : (
                          <ShieldAlert size={14} />
                        )}
                        Release
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>

      <div className="kiosk-section">
        <details>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 14, color: '#0b2458' }}>
            Supported Windows editions
          </summary>
          <div style={{ overflowX: 'auto', marginTop: 10 }}>
            <table className="kiosk-editions">
              <thead>
                <tr>
                  <th>Edition</th>
                  <th>Support</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {editions.map((item) => (
                  <tr key={item.edition}>
                    <td><b>{item.edition}</b></td>
                    <td>{item.support}</td>
                    <td>{item.level}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>
    </section>
  );
}
