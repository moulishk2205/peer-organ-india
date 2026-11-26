import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { tr, trn, LangSwitch } from '../lib/i18n';
import { useAuth } from '../lib/auth';
import { LivingBackground } from './LivingBackground';
import '../public-shell.css';

const LINKS: [string, string][] = [
  ['/#platform', tr("Platform")],
  ['/#how', tr("How it works")],
  ['/#faq', 'FAQ'],
  ['/blood', tr("Blood")],
  ['/learn', tr("Learn")],
  ['/transparency', tr("Transparency")],
];

/** Shell for every public page: floating nav, full height mobile menu, footer with legal links. */
export function PublicLayout({ children, life }: { children: ReactNode; life?: boolean }) {
  const { user } = useAuth();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setOpen(false);
  }, [loc.pathname, loc.hash]);
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', esc);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  const current = (to: string) => (to.startsWith('/#') ? loc.pathname === '/' && loc.hash === to.slice(1) : loc.pathname === to);
  const account = user ? (
    <Link className="pbtn sm hide-sm" to={user.kind === 'STAFF' ? '/staff' : '/me'}>{tr("My account")}</Link>
  ) : (
    <Link className="pbtn sm hide-sm" to="/login">{tr("Sign in")}</Link>
  );

  return (
    <div className={`public ${life ? 'with-life' : ''}`}>
      <div className="pnav-wrap">
        <nav className="pnav" aria-label={tr("Main")}>
          <Link to="/" className="brand" aria-label={tr("Peer Organ India home")}>
            <img src="/favicon.svg" alt="" />
            {tr("Peer Organ India")}
          </Link>
          <div className="links">
            {LINKS.map(([to, label]) => (
              <Link key={to} to={to} aria-current={current(to) ? 'page' : undefined}>{label}</Link>
            ))}
          </div>
          <div className="end">
            <LangSwitch />
            {account}
            <Link className="pbtn sm primary hide-sm" to="/hospitals/apply">{tr("Apply to join")}</Link>
            <button className="menu-toggle" aria-expanded={open} aria-controls="mobile-menu" aria-label={open ? tr("Close menu") : tr("Open menu")} onClick={() => setOpen(!open)}>
              <span />
              <span />
            </button>
          </div>
        </nav>
      </div>
      {open && (
        <div id="mobile-menu" className="mobile-menu" role="dialog" aria-modal="true" aria-label={tr("Menu")}>
          {[...LINKS, ['/login/citizen', tr("Pledge to donate")] as [string, string], [user ? (user.kind === 'STAFF' ? '/staff' : '/me') : '/login', user ? tr("My account") : tr("Sign in")] as [string, string]].map(([to, label], i) => (
            <Link key={to} to={to} aria-current={current(to) ? 'page' : undefined} style={{ animationDelay: `${Math.min(i * 60, 400)}ms` }}>{label}</Link>
          ))}
          <Link className="pbtn primary lg" to="/hospitals/apply" style={{ animationDelay: '400ms' }}>{tr("Apply to join the network")}</Link>
        </div>
      )}
      {life && <LivingBackground tone="dark" />}
      <main id="main">{children}</main>
      <footer className="pfoot">
        <div className="pfoot-inner">
          <div>
            <Link to="/" className="brand" style={{ display: 'inline-flex', gap: 8, alignItems: 'center', color: 'var(--lp-text)', font: '600 16px/24px var(--font)' }}>
              <img src="/favicon.svg" alt="" width={24} height={24} />
              {tr("Peer Organ India")}
            </Link>
            <p className="caption-2" style={{ color: 'var(--lp-faint)', marginTop: 12, maxWidth: 360 }}>
              {tr("The state transplant network for hospitals. Aligned with the Transplantation of Human Organs and Tissues Act 1994 and Rules 2014. Buying or selling organs is a crime.")}
            </p>
          </div>
          <div>
            <h2>{tr("For hospitals")}</h2>
            <ul>
              <li><Link to="/hospitals/apply">{tr("Apply to join")}</Link></li>
              <li><Link to="/login/staff">{tr("Staff sign in")}</Link></li>
              <li><Link to="/#how">{tr("How it works")}</Link></li>
            </ul>
          </div>
          <div>
            <h2>{tr("For citizens")}</h2>
            <ul>
              <li><Link to="/login/citizen">{tr("Pledge to donate")}</Link></li>
              <li><Link to="/learn">{tr("Learn about donation")}</Link></li>
              <li><Link to="/transparency">{tr("Transparency report")}</Link></li>
            </ul>
          </div>
          <div>
            <h2>{tr("Legal")}</h2>
            <ul>
              <li><Link to="/privacy">{tr("Privacy policy")}</Link></li>
              <li><Link to="/terms">{tr("Terms of use")}</Link></li>
            </ul>
          </div>
        </div>
        <div className="legal">
          <span>{trn("© {0} Peer Organ India. Demonstration build with fictional data.", { 0: new Date().getFullYear() })}</span>
          <span>{tr("We use one essential sign in cookie and no tracking.")}</span>
        </div>
      </footer>
    </div>
  );
}
