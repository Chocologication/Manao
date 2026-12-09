import { createBrowserRouter, Navigate, Outlet } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { ErrorRecoveryView } from '../components/feedback/AppErrorBoundary';
import { NotFoundPage } from '../components/feedback/NotFoundPage';
import { ChangePasswordPage } from '../features/auth/ChangePasswordPage';
import { ForgotPasswordPage } from '../features/auth/ForgotPasswordPage';
import { LoginPage } from '../features/auth/LoginPage';
import { RegisterPage } from '../features/auth/RegisterPage';
import { RequireAuth } from '../features/auth/RequireAuth';
import { EntryRouteLayout } from '../features/auth/EntryLayout';
import { ProjectRoutePage } from '../features/projects/ProjectRoutePage';
import { ProjectsPage } from '../features/projects/ProjectsPage';
import { PublicRunSharePage } from '../features/shares/PublicRunSharePage';
import { MyRunSharesPage } from '../features/shares/MyRunSharesPage';
import { TeamsPage } from '../features/teams/TeamsPage';
import { TeamDetailPage } from '../features/teams/TeamDetailPage';
import { TeamTaskDetailPage } from '../features/teams/TeamTaskDetailPage';
import { TeamMemberProjectStatusPage } from '../features/teams/TeamMemberProjectStatusPage';

const router = createBrowserRouter([
  {
    element: <Outlet />,
    errorElement: <ErrorRecoveryView />,
    children: [
      {
        path: '/',
        element: <Navigate to="/projects" replace />,
      },
      {
        element: <EntryRouteLayout />,
        children: [
          { path: '/login', element: <LoginPage /> },
          { path: '/register', element: <RegisterPage /> },
          { path: '/forgot-password', element: <ForgotPasswordPage /> },
        ],
      },
      {
        path: '/account',
        element: <RequireAuth />,
        children: [{ path: 'password', element: <ChangePasswordPage /> }, { path: 'shares', element: <MyRunSharesPage /> }],
      },
      { path: '/shares/:token', element: <PublicRunSharePage /> },
      {
        path: '/projects',
        element: <RequireAuth />,
        children: [
          { index: true, element: <ProjectsPage /> },
          { path: ':projectId', element: <ProjectRoutePage /> },
          { path: ':projectId/overview', element: <ProjectRoutePage /> },
          { path: ':projectId/compare', element: <ProjectRoutePage /> },
        ],
      },
      {
        path: '/teams',
        element: <RequireAuth />,
        children: [
          { index: true, element: <TeamsPage /> },
          { path: ':teamId', element: <TeamDetailPage /> },
          { path: ':teamId/tasks/:taskId', element: <TeamTaskDetailPage /> },
          { path: ':teamId/tasks/:taskId/projects/:projectId/status', element: <TeamMemberProjectStatusPage /> },
        ],
      },
      {
        path: '*',
        element: <NotFoundPage />,
      },
    ],
  },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
