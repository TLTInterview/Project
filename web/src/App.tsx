import { ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Layout } from './components/Layout';
import { Spinner } from './components/ui';
import { useAuth } from './lib/auth';
import { SocketProvider } from './lib/socket';
import { AccountPage } from './pages/Account';
import { BoardPage } from './pages/Board';
import { DashboardPage } from './pages/Dashboard';
import { LoginPage } from './pages/Login';
import { MyTimePage } from './pages/MyTime';
import { ProjectActivityPage } from './pages/ProjectActivity';
import { ProjectLayout } from './pages/ProjectLayout';
import { ProjectOverviewPage } from './pages/ProjectOverview';
import { ProjectsPage } from './pages/Projects';
import { ProjectTimePage } from './pages/ProjectTime';
import { UsersPage } from './pages/Users';

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  if (user.mustChangePassword && location.pathname !== '/account') return <Navigate to="/account" replace />;
  return <SocketProvider userId={user.id}>{children}</SocketProvider>;
}

function AdminOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return user?.role === 'ADMIN' ? <>{children}</> : <Navigate to="/" replace />;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="projects" element={<ProjectsPage />} />
        <Route path="projects/:projectId" element={<ProjectLayout />}>
          <Route index element={<Navigate to="board" replace />} />
          <Route path="board" element={<BoardPage />} />
          <Route path="overview" element={<ProjectOverviewPage />} />
          <Route path="activity" element={<ProjectActivityPage />} />
          <Route path="time" element={<ProjectTimePage />} />
        </Route>
        <Route path="time" element={<MyTimePage />} />
        <Route path="account" element={<AccountPage />} />
        <Route
          path="users"
          element={
            <AdminOnly>
              <UsersPage />
            </AdminOnly>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
