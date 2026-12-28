import { useCallback, useEffect, useState } from 'react';
import { BookOpen, GraduationCap, RefreshCw, Search, Users } from 'lucide-react';

type SchoolClass = {
  id: string;
  name: string;
  grade: number;
  section: string | null;
  parentId: string | null;
  studentCount: number;
};

export function TeacherClassesWorkspace({ accessToken }: { accessToken: string }) {
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`${API}/api/teacher-workspace/options`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.message || data.error || 'Could not load classes.');
      }
      setClasses(Array.isArray(data.classes) ? data.classes : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load classes.');
    } finally {
      setLoading(false);
    }
  }, [API, accessToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = classes
    .filter((x) => !x.parentId)
    .map((parent) => {
      const sections = classes.filter((x) => x.parentId === parent.id);
      const learners = sections.length
        ? sections.reduce((n, s) => n + Number(s.studentCount || 0), 0)
        : Number(parent.studentCount || 0);
      return { ...parent, sections, learners };
    })
    .filter((x) => x.name.toLowerCase().includes(query.trim().toLowerCase()));

  const totalLearners = rows.reduce((n, x) => n + x.learners, 0);
  const totalSections = rows.reduce((n, x) => n + x.sections.length, 0);

  return (
    <div className="tg-classes-page">
      <div className="tg-classes-toolbar">
        <div className="tg-classes-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search classes…"
            aria-label="Search classes"
          />
        </div>
        <button
          type="button"
          className="tg-btn tg-btn-outline"
          onClick={() => void load()}
          disabled={loading}
        >
          <RefreshCw size={15} className={loading ? 'tg-spin' : ''} />
          {loading ? 'Refreshing' : 'Refresh'}
        </button>
      </div>

      <section className="tg-classes-stats" aria-label="Classes summary">
        <article className="tg-classes-stat">
          <span className="tg-classes-stat-icon" aria-hidden="true">
            <Users size={18} />
          </span>
          <div>
            <span>Classes</span>
            <strong>{loading ? '—' : rows.length}</strong>
          </div>
        </article>
        <article className="tg-classes-stat">
          <span className="tg-classes-stat-icon" aria-hidden="true">
            <GraduationCap size={18} />
          </span>
          <div>
            <span>Learners</span>
            <strong>{loading ? '—' : totalLearners.toLocaleString()}</strong>
          </div>
        </article>
        <article className="tg-classes-stat">
          <span className="tg-classes-stat-icon" aria-hidden="true">
            <BookOpen size={18} />
          </span>
          <div>
            <span>Sections</span>
            <strong>{loading ? '—' : totalSections}</strong>
          </div>
        </article>
      </section>

      <section className="tg-classes-panel">
        <div className="tg-classes-panel-head">
          <h2>My Classes</h2>
        </div>

        {error && (
          <div className="tg-classes-error" role="alert">
            <span>{error}</span>
            <button type="button" className="tg-btn tg-btn-outline" onClick={() => void load()}>
              Retry
            </button>
          </div>
        )}

        {loading ? (
          <div className="tg-classes-empty">
            <RefreshCw size={22} className="tg-spin" />
            <span>Loading classes…</span>
          </div>
        ) : rows.length > 0 ? (
          <div className="tg-classes-grid">
            {rows.map((item) => (
              <article className="tg-classes-card" key={item.id}>
                <div className="tg-classes-card-head">
                  <span className="tg-classes-card-icon" aria-hidden="true">
                    <GraduationCap size={20} />
                  </span>
                  <div className="tg-classes-card-title">
                    <h3>{item.name}</h3>
                    <span>
                      {item.sections.length}{' '}
                      {item.sections.length === 1 ? 'section' : 'sections'}
                    </span>
                  </div>
                  <div className="tg-classes-card-count">
                    <strong>{item.learners.toLocaleString()}</strong>
                    <small>learners</small>
                  </div>
                </div>

                {item.sections.length > 0 && (
                  <div className="tg-classes-sections">
                    {item.sections.map((section) => (
                      <div className="tg-classes-section-row" key={section.id}>
                        <span>{section.name}</span>
                        <b>{Number(section.studentCount || 0)}</b>
                      </div>
                    ))}
                  </div>
                )}
              </article>
            ))}
          </div>
        ) : (
          <div className="tg-classes-empty">
            <Users size={26} />
            <b>No classes found</b>
          </div>
        )}
      </section>
    </div>
  );
}
