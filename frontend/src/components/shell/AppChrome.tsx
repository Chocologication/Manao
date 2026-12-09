import { useRef, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router';
import { LogOut, Mail } from 'lucide-react';
import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import { logout } from '@/app/appRuntime';
import { Brand } from '@/components/ui/Brand';
import { Button } from '@/components/ui/button';
import { useReducedMotion } from '@/features/preferences/motionPreferences';
import { useMyPendingInvitations } from '@/features/teams/teamQueries';
import { AccountPanel } from './AccountPanel';

gsap.registerPlugin(useGSAP);

export function AppChrome({ title, children, readOnly = false }: {
  title: string;
  children: ReactNode;
  readOnly?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  const { pathname } = useLocation();
  const isTeamPage = pathname.startsWith('/teams');
  const invitations = useMyPendingInvitations(!readOnly);
  const pendingCount = readOnly || invitations.isError ? 0 : invitations.data?.length ?? 0;

  useGSAP(() => {
    if (reducedMotion) return;
    const media = gsap.matchMedia();
    media.add('(prefers-reduced-motion: no-preference)', () => {
      gsap.fromTo('.lab-page-heading, .lab-console-intro, .lab-summary-strip',
        { opacity: 0, y: 18 },
        { opacity: 1, y: 0, duration: 0.55, stagger: 0.08, ease: 'power3.out' });
    });
    return () => media.revert();
  }, { scope: root, dependencies: [reducedMotion], revertOnUpdate: true });

  return (
    <div ref={root} className="lab-console flex min-h-full flex-col bg-background text-foreground">
      <header className="lab-app-header">
        <Brand />
        <nav aria-label="主导航" className="lab-primary-nav">
          <NavLink to="/projects">我的项目</NavLink>
          <NavLink to="/teams">我的团队</NavLink>
        </nav>
        <div className="lab-user">
          {pendingCount > 0 && (
            <Button variant="ghost" size="sm" render={<NavLink to="/teams#invitations" />}
              aria-label={`待处理团队邀请 ${pendingCount}`}>
              <Mail /><span>{pendingCount}</span>
            </Button>
          )}
          {!readOnly && <AccountPanel onLogout={logout} />}
          <Button type="button" variant="ghost" size="icon" aria-label="退出登录" title="退出登录" onClick={logout}>
            <LogOut />
          </Button>
        </div>
      </header>
      <main className="lab-console-main">
        <div className="lab-page-heading">
          <p className="lab-eyebrow">{isTeamPage ? '团队协作' : '项目管理'}</p>
          <h1>{title === 'Projects' ? '我的项目' : title}</h1>
        </div>
        {children}
      </main>
    </div>
  );
}
