import { useState, type ReactNode } from 'react';
import {
  Activity,
  BookOpen,
  ClipboardList,
  FileBarChart2,
  FileCheck2,
  FileSpreadsheet,
  FolderOpen,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  Menu,
  ScanFace,
  ShieldAlert,
  Sparkles,
  Users,
  X
} from 'lucide-react';
import { BrandLogo } from '../BrandLogo';
import { useTeacherFeedback } from './TeacherFeedbackContext';

export type TeacherPageId =
  | 'dashboard'
  | 'exams'
  | 'ai-studio'
  | 'my-exams'
  | 'lesson-plans'
  | 'quizzes'
  | 'reports'
  | 'classes'
  | 'live-exams'
  | 'ai-marking'
  | 'identity-review'
  | 'proctor-signals'
  | 'marks-export'
  | 'resources';

const PAGE_TITLES: Record<TeacherPageId, string> = {
  dashboard: 'Dashboard',
  exams: 'Exam Builder',
  'ai-studio': 'AI Studio',
  'my-exams': 'My Exams',
  'lesson-plans': 'Lesson Plans',
  quizzes: 'Quizzes',
  reports: 'Reports',
  classes: 'Classes',
  'live-exams': 'Live Exams',
  'ai-marking': 'Auto-Marking',
  'identity-review': 'Identity',
  'proctor-signals': 'Proctoring',
  'marks-export': 'Marks Export',
  resources: 'Library'
};

interface NavItem {
  id: TeacherPageId;
  label: string;
  path: string;
  icon: typeof LayoutDashboard;
}

const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: 'Workspace',
    items: [
      { id: 'dashboard', label: 'Dashboard', path: '/teacher/dashboard', icon: LayoutDashboard },
      { id: 'exams', label: 'Exam Builder', path: '/teacher/exams', icon: ClipboardList },
      { id: 'ai-studio', label: 'AI Studio', path: '/teacher/ai-studio', icon: Sparkles },
      { id: 'my-exams', label: 'My Exams', path: '/teacher/my-exams', icon: FolderOpen }
    ]
  },
  {
    label: 'Teaching',
    items: [
      { id: 'lesson-plans', label: 'Lesson Plans', path: '/teacher/lesson-plans', icon: BookOpen },
      { id: 'quizzes', label: 'Quizzes', path: '/teacher/quizzes', icon: HelpCircle },
      { id: 'reports', label: 'Reports', path: '/teacher/reports', icon: FileBarChart2 },
      { id: 'classes', label: 'Classes', path: '/teacher/classes', icon: Users }
    ]
  },
  {
    label: 'Review',
    items: [
      { id: 'live-exams', label: 'Live Exams', path: '/teacher/live-exams', icon: Activity },
      { id: 'ai-marking', label: 'Auto-Marking', path: '/teacher/ai-marking', icon: FileCheck2 },
      { id: 'identity-review', label: 'Identity', path: '/teacher/identity-review', icon: ScanFace },
      { id: 'proctor-signals', label: 'Proctoring', path: '/teacher/proctor-signals', icon: ShieldAlert },
      { id: 'marks-export', label: 'Marks Export', path: '/teacher/marks-export', icon: FileSpreadsheet },
      { id: 'resources', label: 'Library', path: '/teacher/resources', icon: BookOpen }
    ]
  }
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'T';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function TeacherShell({
  activePage,
  fullName,
  onNavigate,
  onLogout,
  headerAction,
  children
}: {
  activePage: TeacherPageId;
  fullName: string;
  onNavigate: (path: string) => void;
  onLogout: () => void;
  headerAction?: ReactNode;
  children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { confirm } = useTeacherFeedback();

  const handleSelect = (path: string) => {
    setMenuOpen(false);
    onNavigate(path);
  };

  const handleLogoutClick = async () => {
    const ok = await confirm({
      title: 'Do you want to sign out?',
      message: 'Make sure your latest drafts are saved before leaving.',
      confirmLabel: 'Yes, sign out',
      tone: 'danger'
    });
    if (ok) onLogout();
  };

  return (
    <div className="tg-shell">
      <aside className={menuOpen ? 'tg-sidebar open' : 'tg-sidebar'} aria-label="Teacher navigation">
        <div className="tg-brand-row">
          <BrandLogo size="sm" />
          <button type="button" className="tg-close-btn" onClick={() => setMenuOpen(false)} aria-label="Close navigation">
            <X size={20} />
          </button>
        </div>

        <nav className="tg-nav-scroll">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <div className="tg-nav-group-label">{group.label}</div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={active ? 'tg-nav-item active' : 'tg-nav-item'}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => handleSelect(item.path)}
                  >
                    <Icon size={17} strokeWidth={1.9} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="tg-sidebar-footer">
          <div className="tg-avatar" aria-hidden="true">{getInitials(fullName)}</div>
          <div className="tg-profile-meta">
            <strong>{fullName || 'Teacher'}</strong>
            <span>Teacher</span>
          </div>
          <button type="button" className="tg-logout-btn" onClick={() => void handleLogoutClick()} aria-label="Sign out" title="Sign out">
            <LogOut size={16} />
          </button>
        </div>
      </aside>

      {menuOpen && (
        <button
          type="button"
          className="tg-scrim"
          aria-label="Close menu"
          onClick={() => setMenuOpen(false)}
        />
      )}

      <div className="tg-main">
        <header className="tg-topbar">
          <div className="tg-topbar-left">
            <button
              type="button"
              className="tg-menu-btn"
              onClick={() => setMenuOpen(true)}
              aria-label="Open navigation"
            >
              <Menu size={22} />
            </button>
            <h1 className="tg-topbar-title">{PAGE_TITLES[activePage]}</h1>
          </div>
          <div className="tg-topbar-actions">
            {headerAction}
          </div>
        </header>

        <main className="tg-content">
          {children}
        </main>
      </div>
    </div>
  );
}
