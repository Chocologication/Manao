import { render } from '@testing-library/react';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { login } from '@/api/authApi';
import { AppProviders } from '@/app/AppProviders';
import { authSession } from '@/app/appRuntime';

const createdAt = '2026-12-09T00:00:00Z';
export const team = {
  id: 'team-1', name: '示例团队', description: '', captainId: 'user-alice', role: 'CAPTAIN',
  state: 'ACTIVE', memberCount: 1, taskCount: 0, materialCount: 0, createdAt, updatedAt: createdAt,
} as const;
export const teamPath = '/api/v1/teams/team-1';
export const taskPath = `${teamPath}/tasks/task-1`;

export async function renderTeamRoute(routes: RouteObject[], initialEntry: string) {
  authSession.authenticate(await login({ username: 'alice', password: 'demo-pass' }));
  const router = createMemoryRouter(routes, { initialEntries: [initialEntry] });
  render(<AppProviders><RouterProvider router={router} /></AppProviders>);
  return router;
}
