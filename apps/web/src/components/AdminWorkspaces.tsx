import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { SectionLoader } from './AppLoadingScreen';
import {
  Building2,
  CheckCircle2,
  GraduationCap,
  Landmark,
  LoaderCircle,
  LogOut,
  Plus,
  ShieldCheck,
  Users,
  XCircle
} from 'lucide-react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { BrandLogo } from './BrandLogo';
import { KioskManagementPanel } from './KioskManagementPanel';
import { GentelellaStatGrid } from './GentelellaStatGrid';
import { useTeacherFeedback } from './teacher/TeacherFeedbackContext';

const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

async function api(path: string, token?: string, body?: unknown) {
  const response = await fetch(`${API}/api${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || data.error || 'Request failed.');
  }
  return data;
}

type LocationOption = { code: string; name: string };
async function loadRwandaLocations(
  level: string,
  parent?: string
): Promise<LocationOption[]> {
  const query = parent ? `?parent=${encodeURIComponent(parent)}` : '';
  const data = await api(`/institutions/locations/rwanda/${level}${query}`);
  return data.locations || [];
}

type Institution = {
  id: string;
  name: string;
  status: string;
  contactEmail: string;
  contactName: string;
  contactPhone: string;
  address: string;
  createdAt: string;
  itTeacherCount: number;
  teacherCount: number;
  studentCount: number;
  provinceName?: string;
  districtName?: string;
  sectorName?: string;
  cellName?: string;
  villageName?: string;
  reviewNote?: string;
};

type Staff = {
  id: string;
  fullName: string;
  email: string;
  role: string;
  createdAt: string;
};

function Shell({
  title,
  children,
  onLogout
}: {
  title: string;
  children: ReactNode;
  onLogout: () => void;
}) {
  const { confirm } = useTeacherFeedback();

  async function handleLogout() {
    const ok = await confirm({
      title: 'Do you want to sign out?',
      confirmLabel: 'Sign out',
      cancelLabel: 'Cancel',
      tone: 'danger'
    });
    if (ok) onLogout();
  }

  return (
    <div className="admin-workspace eg-gentelella-dashboard">
      <aside className="admin-side">
        <BrandLogo size="sm" />
      </aside>
      <main className="admin-main">
        <header className="admin-top">
          <span style={{ fontWeight: 600, color: '#0b2458' }}>{title}</span>
          <span className="admin-top-actions">
            <button
              type="button"
              className="admin-logout"
              onClick={() => void handleLogout()}
            >
              <LogOut size={15} aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </span>
        </header>
        <section className="admin-content">
          <div className="admin-page-heading">
            <h1>{title}</h1>
          </div>
          {children}
        </section>
      </main>
    </div>
  );
}

export function InstitutionRegistrationPage() {
  const [form, setForm] = useState({
    institutionName: '',
    contactName: '',
    contactEmail: '',
    contactPhone: '',
    address: '',
    provinceCode: '',
    districtCode: '',
    sectorCode: '',
    cellCode: '',
    villageCode: ''
  });
  const [provinces, setProvinces] = useState<LocationOption[]>([]);
  const [districts, setDistricts] = useState<LocationOption[]>([]);
  const [sectors, setSectors] = useState<LocationOption[]>([]);
  const [cells, setCells] = useState<LocationOption[]>([]);
  const [villages, setVillages] = useState<LocationOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    void loadRwandaLocations('provinces')
      .then(setProvinces)
      .catch(() => setError('Could not load locations.'));
  }, []);
  useEffect(() => {
    setDistricts([]);
    setSectors([]);
    setCells([]);
    setVillages([]);
    if (form.provinceCode) {
      void loadRwandaLocations('districts', form.provinceCode)
        .then(setDistricts)
        .catch(() => setError('Could not load districts.'));
    }
  }, [form.provinceCode]);
  useEffect(() => {
    setSectors([]);
    setCells([]);
    setVillages([]);
    if (form.districtCode) {
      void loadRwandaLocations('sectors', form.districtCode)
        .then(setSectors)
        .catch(() => setError('Could not load sectors.'));
    }
  }, [form.districtCode]);
  useEffect(() => {
    setCells([]);
    setVillages([]);
    if (form.sectorCode) {
      void loadRwandaLocations('cells', form.sectorCode)
        .then(setCells)
        .catch(() => setError('Could not load cells.'));
    }
  }, [form.sectorCode]);
  useEffect(() => {
    setVillages([]);
    if (form.cellCode) {
      void loadRwandaLocations('villages', form.cellCode)
        .then(setVillages)
        .catch(() => setError('Could not load villages.'));
    }
  }, [form.cellCode]);

  function update(key: keyof typeof form, value: string) {
    setForm((old) => ({ ...old, [key]: value }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const data = await api('/institutions/register', undefined, form);
      setSuccess(`Application received for ${data.institution.name}.`);
      setForm({
        institutionName: '',
        contactName: '',
        contactEmail: '',
        contactPhone: '',
        address: '',
        provinceCode: '',
        districtCode: '',
        sectorCode: '',
        cellCode: '',
        villageCode: ''
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="institution-register-page">
      <div className="register-brand">
        <BrandLogo size="lg" />
      </div>
      <div className="register-layout">
        <div className="register-intro">
          <h1>Register Institution</h1>
          <div className="register-step">
            <span><CheckCircle2 size={18} /></span>
            <div><b>1. Submit details</b></div>
          </div>
          <div className="register-step">
            <span><ShieldCheck size={18} /></span>
            <div><b>2. Approval</b></div>
          </div>
          <div className="register-step">
            <span><Building2 size={18} /></span>
            <div><b>3. Admin access</b></div>
          </div>
        </div>
        <form className="register-card" onSubmit={submit}>
          <div className="register-card-heading">
            <Building2 size={20} />
            <h2>Application</h2>
          </div>
          {error && <div className="admin-alert error">{error}</div>}
          {success && <div className="admin-alert success">{success}</div>}
          <label>
            Institution name
            <Input
              required
              value={form.institutionName}
              onChange={(e) => update('institutionName', e.target.value)}
              placeholder="School name"
            />
          </label>
          <label>
            Contact name
            <Input
              required
              value={form.contactName}
              onChange={(e) => update('contactName', e.target.value)}
              placeholder="Full name"
            />
          </label>
          <label>
            Contact email
            <Input
              required
              type="email"
              value={form.contactEmail}
              onChange={(e) => update('contactEmail', e.target.value)}
              placeholder="name@school.rw"
            />
          </label>
          <label>
            Phone
            <Input
              required
              value={form.contactPhone}
              onChange={(e) => update('contactPhone', e.target.value)}
              placeholder="+250 7XX XXX XXX"
            />
          </label>
          <label>
            Province / City
            <select
              required
              value={form.provinceCode}
              onChange={(e) =>
                setForm((old) => ({
                  ...old,
                  provinceCode: e.target.value,
                  districtCode: '',
                  sectorCode: '',
                  cellCode: '',
                  villageCode: ''
                }))
              }
            >
              <option value="">Select province</option>
              {provinces.map((item) => (
                <option key={item.code} value={item.code}>{item.name}</option>
              ))}
            </select>
          </label>
          <label>
            District
            <select
              required
              disabled={!form.provinceCode}
              value={form.districtCode}
              onChange={(e) =>
                setForm((old) => ({
                  ...old,
                  districtCode: e.target.value,
                  sectorCode: '',
                  cellCode: '',
                  villageCode: ''
                }))
              }
            >
              <option value="">Select district</option>
              {districts.map((item) => (
                <option key={item.code} value={item.code}>{item.name}</option>
              ))}
            </select>
          </label>
          <label>
            Sector
            <select
              required
              disabled={!form.districtCode}
              value={form.sectorCode}
              onChange={(e) =>
                setForm((old) => ({
                  ...old,
                  sectorCode: e.target.value,
                  cellCode: '',
                  villageCode: ''
                }))
              }
            >
              <option value="">Select sector</option>
              {sectors.map((item) => (
                <option key={item.code} value={item.code}>{item.name}</option>
              ))}
            </select>
          </label>
          <label>
            Cell
            <select
              required
              disabled={!form.sectorCode}
              value={form.cellCode}
              onChange={(e) =>
                setForm((old) => ({
                  ...old,
                  cellCode: e.target.value,
                  villageCode: ''
                }))
              }
            >
              <option value="">Select cell</option>
              {cells.map((item) => (
                <option key={item.code} value={item.code}>{item.name}</option>
              ))}
            </select>
          </label>
          <label>
            Village
            <select
              required
              disabled={!form.cellCode}
              value={form.villageCode}
              onChange={(e) => update('villageCode', e.target.value)}
            >
              <option value="">Select village</option>
              {villages.map((item) => (
                <option key={item.code} value={item.code}>{item.name}</option>
              ))}
            </select>
          </label>
          <label>
            Address
            <Input
              value={form.address}
              onChange={(e) => update('address', e.target.value)}
              placeholder="Optional landmark"
            />
          </label>
          <Button type="submit" disabled={busy} className="admin-submit">
            {busy ? <LoaderCircle size={17} className="spin" /> : <Plus size={17} />}
            Submit
          </Button>
        </form>
      </div>
    </div>
  );
}

export function PlatformAdminDashboard({
  accessToken,
  onLogout
}: {
  accessToken: string;
  onLogout: () => void;
}) {
  const { confirm, notify } = useTeacherFeedback();
  const [workspace, setWorkspace] = useState<'institutions' | 'security'>('institutions');
  const [items, setItems] = useState<Institution[]>([]);
  const [filter, setFilter] = useState('pending');
  const [locationSearch, setLocationSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [admin, setAdmin] = useState<Record<string, { name: string; email: string }>>({});
  const [credentials, setCredentials] = useState('');
  const [rejectTarget, setRejectTarget] = useState<Institution | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  async function load() {
    setBusy(true);
    setError('');
    try {
      const data = await api(
        '/institutions/admin' + (filter ? '?status=' + filter : ''),
        accessToken
      );
      setItems(data.institutions || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load institutions.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void load();
  }, [filter, accessToken]);

  const filteredItems = items.filter(
    (item) =>
      !locationSearch.trim() ||
      [
        item.name,
        item.address,
        item.contactEmail,
        item.contactName,
        item.provinceName,
        item.districtName,
        item.sectorName,
        item.cellName,
        item.villageName
      ].some((value) =>
        (value || '').toLowerCase().includes(locationSearch.trim().toLowerCase())
      )
  );

  const platformSummary = [
    { label: 'Institutions', value: items.length, icon: <Building2 size={18} /> },
    {
      label: 'IT Teachers',
      value: items.reduce((sum, item) => sum + Number(item.itTeacherCount || 0), 0),
      icon: <Users size={18} />
    },
    {
      label: 'Students',
      value: items.reduce((sum, item) => sum + Number(item.studentCount || 0), 0),
      icon: <GraduationCap size={18} />
    }
  ];

  async function approve(item: Institution) {
    const value = admin[item.id] || {
      name: item.contactName || '',
      email: item.contactEmail || ''
    };
    if (!value.name.trim() || !value.email.trim()) {
      setError('Enter admin name and email.');
      return;
    }
    const ok = await confirm({
      title: `Do you want to approve ${item.name}?`,
      confirmLabel: 'Approve',
      cancelLabel: 'Cancel',
      tone: 'primary'
    });
    if (!ok) return;
    setError('');
    setNotice('');
    setCredentials('');
    try {
      const data = await api(`/institutions/admin/${item.id}/approve`, accessToken, {
        adminFullName: value.name,
        adminEmail: value.email
      });
      setNotice(`${item.name} approved.`);
      notify(`${item.name} approved`, 'success');
      setCredentials(
        `Email: ${data.approval.admin.email}\nTemporary password: ${data.credentials.temporaryPassword}`
      );
      await load();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Approval failed.';
      setError(msg);
      notify(msg, 'error');
    }
  }

  async function confirmReject(e: FormEvent) {
    e.preventDefault();
    if (!rejectTarget) return;
    const note = rejectReason.trim();
    if (note.length < 5) {
      setError('Enter at least 5 characters.');
      return;
    }
    try {
      await api(`/institutions/admin/${rejectTarget.id}/reject`, accessToken, {
        reviewNote: note
      });
      const msg = `${rejectTarget.name} rejected.`;
      setNotice(msg);
      notify(msg, 'info');
      setRejectTarget(null);
      setRejectReason('');
      await load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Rejection failed.';
      setError(msg);
      notify(msg, 'error');
    }
  }

  return (
    <Shell title="Platform Admin" onLogout={onLogout}>
      <nav className="admin-nav-tabs" aria-label="Platform Admin sections">
        <button
          className={workspace === 'institutions' ? 'active' : ''}
          onClick={() => setWorkspace('institutions')}
        >
          <Building2 size={15} /> Institutions
        </button>
        <button
          className={workspace === 'security' ? 'active' : ''}
          onClick={() => setWorkspace('security')}
        >
          <ShieldCheck size={15} /> Kiosk Security
        </button>
      </nav>

      {workspace === 'institutions' && (
        <>
          <GentelellaStatGrid items={platformSummary} loading={busy} />
          <div className="admin-toolbar">
            <h2>Institutions</h2>
            <div className="admin-toolbar-controls">
              <Input
                value={locationSearch}
                onChange={(e) => setLocationSearch(e.target.value)}
                placeholder="Search school or location…"
              />
              <select value={filter} onChange={(e) => setFilter(e.target.value)}>
                <option value="pending">Pending</option>
                <option value="active">Active</option>
                <option value="rejected">Rejected</option>
                <option value="suspended">Suspended</option>
                <option value="">All</option>
              </select>
            </div>
          </div>

          {error && <div className="admin-alert error">{error}</div>}
          {notice && (
            <div className="admin-alert success">
              {notice}
              {credentials && <pre className="admin-credentials">{credentials}</pre>}
            </div>
          )}

          {busy ? (
            <SectionLoader label="Loading institutions…" />
          ) : filteredItems.length === 0 ? (
            <div className="admin-empty">
              <Landmark size={28} />
              <b>No institutions</b>
            </div>
          ) : (
            <div className="institution-list">
              {filteredItems.map((item) => (
                <article className="institution-card" key={item.id}>
                  <div className="institution-card-top">
                    <div className="institution-avatar">
                      <Building2 size={18} />
                    </div>
                    <div className="institution-card-title">
                      <h3>{item.name}</h3>
                      <span>
                        {item.contactEmail} · {item.contactPhone}
                      </span>
                    </div>
                    <span className={'status-pill ' + item.status}>{item.status}</span>
                  </div>
                  <div className="institution-meta">
                    <span>{item.contactName}</span>
                    <span>
                      {[
                        item.villageName,
                        item.cellName,
                        item.sectorName,
                        item.districtName,
                        item.provinceName
                      ]
                        .filter(Boolean)
                        .join(' · ') ||
                        item.address ||
                        '—'}
                    </span>
                    <span>{new Date(item.createdAt).toLocaleDateString()}</span>
                  </div>
                  {item.status === 'pending' ? (
                    <>
                      <div className="admin-approval-fields">
                        <label>
                          Admin name
                          <Input
                            value={admin[item.id]?.name ?? item.contactName ?? ''}
                            onChange={(e) =>
                              setAdmin((old) => ({
                                ...old,
                                [item.id]: {
                                  name: e.target.value,
                                  email: old[item.id]?.email ?? item.contactEmail ?? ''
                                }
                              }))
                            }
                            placeholder="Full name"
                          />
                        </label>
                        <label>
                          Admin email
                          <Input
                            type="email"
                            value={admin[item.id]?.email ?? item.contactEmail ?? ''}
                            onChange={(e) =>
                              setAdmin((old) => ({
                                ...old,
                                [item.id]: {
                                  name: old[item.id]?.name ?? item.contactName ?? '',
                                  email: e.target.value
                                }
                              }))
                            }
                            placeholder="admin@school.rw"
                          />
                        </label>
                      </div>
                      <div className="institution-actions">
                        <Button onClick={() => void approve(item)}>
                          <CheckCircle2 size={15} /> Approve
                        </Button>
                        <Button
                          variant="destructive"
                          onClick={() => {
                            setRejectTarget(item);
                            setRejectReason('');
                          }}
                        >
                          <XCircle size={15} /> Reject
                        </Button>
                      </div>
                    </>
                  ) : (
                    <div className="institution-counts">
                      <span>{item.itTeacherCount || 0} IT Teachers</span>
                      <span>{item.teacherCount || 0} Teachers</span>
                      <span>{item.studentCount || 0} Students</span>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </>
      )}

      {workspace === 'security' && <KioskManagementPanel accessToken={accessToken} />}

      {rejectTarget && (
        <div
          className="tg-modal-backdrop"
          role="presentation"
          onClick={() => setRejectTarget(null)}
        >
          <form
            className="tg-modal"
            role="alertdialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            onSubmit={confirmReject}
          >
            <div className="tg-modal-head">
              <div className="tg-modal-icon danger">
                <XCircle size={20} />
              </div>
              <h2 className="tg-modal-title">Reject {rejectTarget.name}?</h2>
            </div>
            <label className="eg-reject-field">
              Reason
              <textarea
                required
                minLength={5}
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Reason (min 5 characters)"
              />
            </label>
            <div className="tg-modal-actions">
              <button
                type="button"
                className="tg-btn tg-btn-outline"
                onClick={() => setRejectTarget(null)}
              >
                Cancel
              </button>
              <button type="submit" className="tg-btn tg-btn-danger-solid">
                Reject
              </button>
            </div>
          </form>
        </div>
      )}
    </Shell>
  );
}

export function InstitutionAdminDashboard({
  accessToken,
  onLogout
}: {
  accessToken: string;
  onLogout: () => void;
}) {
  const { notify } = useTeacherFeedback();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [credential, setCredential] = useState('');
  const [staff, setStaff] = useState<Staff[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});

  async function load() {
    try {
      const data = await api('/staff', accessToken);
      setStaff(data.staff || []);
      setCounts(data.counts || {});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load accounts.');
    }
  }

  useEffect(() => {
    void load();
  }, [accessToken]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setCredential('');
    try {
      const data = await api('/staff', accessToken, { fullName, email });
      setCredential(
        `Email: ${data.credentials.email}\nTemporary password: ${data.credentials.temporaryPassword}`
      );
      setFullName('');
      setEmail('');
      notify('IT Teacher created', 'success');
      await load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not create IT Teacher.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell title="Institution Admin" onLogout={onLogout}>
      <div className="admin-stat-grid">
        <div className="admin-stat">
          <span><Users size={17} /></span>
          <small>IT Teachers</small>
          <b>{counts.it_teacher || staff.length || 0}</b>
        </div>
        <div className="admin-stat">
          <span><GraduationCap size={17} /></span>
          <small>Teachers</small>
          <b>{counts.teacher || 0}</b>
        </div>
        <div className="admin-stat">
          <span><ShieldCheck size={17} /></span>
          <small>Students</small>
          <b>{counts.student || 0}</b>
        </div>
      </div>

      <div className="admin-single-form-wrap">
        <form className="admin-form-card" onSubmit={submit}>
          <div className="register-card-heading">
            <Plus size={18} />
            <h2>Add IT Teacher</h2>
          </div>
          {error && <div className="admin-alert error">{error}</div>}
          <label>
            Full name
            <Input
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Full name"
            />
          </label>
          <label>
            Email
            <Input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="it@school.rw"
            />
          </label>
          <Button type="submit" disabled={busy} className="admin-submit">
            {busy ? 'Creating…' : 'Create'}
          </Button>
          {credential && (
            <div className="admin-alert success">
              <pre className="admin-credentials">{credential}</pre>
            </div>
          )}
        </form>
      </div>

      <section className="institution-it-teachers-section">
        <div className="admin-toolbar">
          <h2>IT Teachers</h2>
        </div>
        <div className="admin-staff-list">
          {staff.map((person) => (
            <div key={person.id}>
              <span className="staff-avatar">
                {person.fullName.slice(0, 1).toUpperCase()}
              </span>
              <span>
                <b>{person.fullName}</b>
                <small>{person.email}</small>
              </span>
              <span className="status-pill active">Active</span>
            </div>
          ))}
          {staff.length === 0 && <div className="admin-empty">No IT Teachers yet.</div>}
        </div>
      </section>
    </Shell>
  );
}

export function StaffManagementPage({ accessToken }: { accessToken: string }) {
  const { notify } = useTeacherFeedback();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [credential, setCredential] = useState('');
  const [staff, setStaff] = useState<Staff[]>([]);

  async function load() {
    try {
      const data = await api('/staff', accessToken);
      setStaff(data.staff || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load teachers.');
    }
  }

  useEffect(() => {
    void load();
  }, [accessToken]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setCredential('');
    try {
      const data = await api('/staff', accessToken, { fullName, email });
      setCredential(
        `Email: ${data.credentials.email}\nTemporary password: ${data.credentials.temporaryPassword}`
      );
      setFullName('');
      setEmail('');
      notify('Teacher created', 'success');
      await load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not create teacher.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="staff-management-page">
      <div className="admin-single-form-wrap">
        <form className="admin-form-card" onSubmit={submit}>
          <div className="register-card-heading">
            <GraduationCap size={18} />
            <h2>Add Teacher</h2>
          </div>
          {error && <div className="admin-alert error">{error}</div>}
          <label>
            Full name
            <Input
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Full name"
            />
          </label>
          <label>
            Email
            <Input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="teacher@school.rw"
            />
          </label>
          <Button type="submit" disabled={busy} className="admin-submit">
            {busy ? 'Creating…' : 'Create'}
          </Button>
          {credential && (
            <div className="admin-alert success">
              <pre className="admin-credentials">{credential}</pre>
            </div>
          )}
        </form>
      </div>

      <div className="admin-toolbar">
        <h2>Teachers</h2>
      </div>
      <div className="admin-staff-list">
        {staff.map((person) => (
          <div key={person.id}>
            <span className="staff-avatar">
              {person.fullName.slice(0, 1).toUpperCase()}
            </span>
            <span>
              <b>{person.fullName}</b>
              <small>{person.email}</small>
            </span>
            <span className="status-pill active">Active</span>
          </div>
        ))}
        {staff.length === 0 && <div className="admin-empty">No teachers yet.</div>}
      </div>
    </div>
  );
}
