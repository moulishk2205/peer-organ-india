import type { ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { BookOpen, Drop, House, Moon, SignOut, Sun, UserCircle } from '@phosphor-icons/react';
import { tr, trn, LangSwitch } from '../lib/i18n';
import { useAuth } from '../lib/auth';
import { useTheme } from '../lib/theme';
import '../pages/citizen/citizen.css';

/**
 * The signed-in citizen portal: a calm app shell with its own header. The public website's
 * marketing menu (Platform, FAQ, Apply to join…) does not follow people in here.
 */
export function CitizenLayout({ children }: { children: ReactNode }) {
  const { logout } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const { theme, toggle } = useTheme();
  const tab = new URLSearchParams(loc.search).get('tab');
  const links: { to: string; label: string; icon: typeof House; on: boolean }[] = [
    { to: '/me', label: tr("Home"), icon: House, on: !tab || !['blood', 'profile'].includes(tab) },
    { to: '/me?tab=blood', label: tr("Blood donation"), icon: Drop, on: tab === 'blood' },
    { to: '/me?tab=profile', label: tr("Profile"), icon: UserCircle, on: tab === 'profile' },
  ];
  return (
    <div className="cz">
      <header className="cz-top">
        <div className="cz-top-inner">
          <Link to="/me" className="cz-brand" aria-label={tr("Peer Organ India, my dashboard")}>
            <img src="/favicon.svg" alt="" width={28} height={28} />
            <span>{tr("Peer Organ India")}</span>
          </Link>
          <nav className="cz-nav" aria-label={tr("Citizen portal")}>
            {links.map((l) => (
              <Link key={l.to} to={l.to} aria-current={l.on ? 'page' : undefined}><l.icon size={18} weight={l.on ? 'fill' : 'regular'} aria-hidden /><span>{l.label}</span></Link>
            ))}
            <Link to="/learn"><BookOpen size={18} aria-hidden /><span>{tr("Learn")}</span></Link>
          </nav>
          <div className="cz-actions">
            <LangSwitch />
            <button className="btn ghost sm cz-icon" onClick={toggle} aria-label={theme === 'dark' ? tr("Switch to light theme") : tr("Switch to dark theme")}>{theme === 'dark' ? <Sun size={18} aria-hidden /> : <Moon size={18} aria-hidden />}</button>
            <button className="btn sm" onClick={async () => { await logout(); nav('/'); }} aria-label={tr("Sign out")}><SignOut size={16} aria-hidden /><span className="cz-hide-sm">{tr("Sign out")}</span></button>
          </div>
        </div>
      </header>
      <main id="main" className="cz-main">{children}</main>
      <footer className="cz-foot">
        <span>{trn("Peer Organ India · {0}", { 0: new Date().getFullYear() })}</span>
        <span className="grow" />
        <Link to="/privacy">{tr("Privacy")}</Link>
        <Link to="/terms">{tr("Terms")}</Link>
        <Link to="/transparency">{tr("Transparency report")}</Link>
      </footer>
    </div>
  );
}
