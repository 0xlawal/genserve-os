import { Navigate, Route, Routes, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from './auth';
import { Spinner } from './ui';
import { ThemeToggle } from './theme';
import LoginPage from './pages/Login';
import TodayPage from './pages/Today';
import JobsPage from './pages/Jobs';
import JobDetailPage from './pages/JobDetail';
import NewJobPage from './pages/NewJob';
import AssetsPage from './pages/Assets';
import AssetDetailPage from './pages/AssetDetail';
import CustomersPage from './pages/Customers';
import AgreementsPage from './pages/Agreements';
import ImportPage from './pages/Import';
import ChecklistsPage from './pages/Checklists';
import ReportPage from './pages/Report';
import TeamPage from './pages/Team';
import MoneyPage from './pages/Money';
import AuditPage from './pages/Audit';
import MobileHome from './mobile/MobileHome';
import MobileJob from './mobile/MobileJob';

const NAV = [
  { to: '/', label: 'Today' },
  { to: '/jobs', label: 'Jobs' },
  { to: '/assets', label: 'Assets' },
  { to: '/customers', label: 'Customers' },
  { to: '/agreements', label: 'Agreements' },
  { to: '/import', label: 'Import' },
  { to: '/checklists', label: 'Checklists' },
  { to: '/money', label: 'Money' },
];

function OfficeLayout({ children }: { children: React.ReactNode }) {
  const { user, business, logout } = useAuth();
  const navigate = useNavigate();
  const office = user && user.role !== 'technician';
  return (
    <div className="min-h-screen">
      <header className="no-print sticky top-0 z-20 border-b border-[var(--color-line)] bg-[var(--color-card)]">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-2">
          <div className="font-bold text-[var(--color-brand)]">GenServe<span className="text-[var(--color-ink)]"> OS</span></div>
          {office && (
            <nav className="flex flex-1 gap-1 overflow-x-auto" aria-label="Main">
              {NAV.map((n) => (
                <NavLink
                  key={n.to}
                  to={n.to}
                  end={n.to === '/'}
                  className={({ isActive }) =>
                    `rounded-md px-3 py-2 text-sm font-semibold ${
                      isActive ? 'bg-[var(--color-brand-soft)] text-[var(--color-brand-dark)]' : 'text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]'
                    }`
                  }
                >
                  {n.label}
                </NavLink>
              ))}
            </nav>
          )}
          <div className="ml-auto flex items-center gap-3 text-sm">
            <ThemeToggle />
            {user?.role === 'owner' && (
              <NavLink to="/team" className="text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]">Team</NavLink>
            )}
            {user?.role !== 'technician' && (
              <NavLink to="/audit" className="text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]">Audit</NavLink>
            )}
            <span className="hidden text-[var(--color-ink-soft)] sm:inline">
              {user?.name} · {user?.role}
            </span>
            <button
              className="btn btn-outline !min-h-0 !px-3 !py-1.5 text-xs"
              onClick={async () => {
                await logout();
                navigate('/login');
              }}
            >
              Sign out
            </button>
          </div>
        </div>
        {business?.is_demo === 1 && (
          <div className="bg-[var(--color-urgent-soft)] px-4 py-1.5 text-center text-xs font-semibold text-[var(--color-urgent)]">
            DEMO DATA — this workspace contains fictional sample records. Remove before a customer workspace goes live.
          </div>
        )}
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}

export default function App() {
  const { user, loading } = useAuth();
  if (loading) return <div className="p-10"><Spinner /></div>;
  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }
  if (user.role === 'technician') {
    return (
      <Routes>
        <Route path="/m/job/:id" element={<MobileJob />} />
        <Route path="*" element={<MobileHome />} />
      </Routes>
    );
  }
  return (
    <OfficeLayout>
      <Routes>
        <Route path="/" element={<TodayPage />} />
        <Route path="/jobs" element={<JobsPage />} />
        <Route path="/jobs/new" element={<NewJobPage />} />
        <Route path="/jobs/:id" element={<JobDetailPage />} />
        <Route path="/assets" element={<AssetsPage />} />
        <Route path="/assets/:id" element={<AssetDetailPage />} />
        <Route path="/customers" element={<CustomersPage />} />
        <Route path="/agreements" element={<AgreementsPage />} />
        <Route path="/import" element={<ImportPage />} />
        <Route path="/checklists" element={<ChecklistsPage />} />
        <Route path="/report/:id" element={<ReportPage />} />
        <Route path="/money" element={<MoneyPage />} />
        <Route path="/audit" element={<AuditPage />} />
        <Route path="/team" element={<TeamPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </OfficeLayout>
  );
}