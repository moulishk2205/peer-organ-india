import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useLive, useLiveRefresh } from '../lib/live';
import { api } from '../lib/api';
import { ROLE_LABELS } from '../lib/format';
import { LivingBackground } from './LivingBackground';
import { useTheme } from '../lib/theme';
import {
  Ambulance, ArrowsClockwise, Drop, ArrowsLeftRight, Bell, ChartBar, ChatCircleText, CheckSquare, ClockCounterClockwise, EnvelopeSimple, FirstAidKit, Flag,
  CaretRight, Gauge, Gear, Heartbeat, Hospital, Info, List, ListChecks, Moon, QrCode, Scales, SignOut, Sparkle, Sun, UsersThree, Warning, X, type Icon,
} from '@phosphor-icons/react';
import { tr, trn, LangSwitch } from '../lib/i18n';

type Item = { to: string; label: string; icon: Icon; roles?: string[]; count?: number };

/** Phosphor icons (skill B6). Regular weight in the menu, bold for the active item. */
const IC = {
  home: Gauge, case: FirstAidKit, offer: ArrowsLeftRight, list: ListChecks, ai: Sparkle, update: ChatCircleText, check: CheckSquare,
  living: Heartbeat, swap: ArrowsClockwise, truck: Ambulance, box: QrCode, mail: EnvelopeSimple, chart: ChartBar, hosp: Hospital,
  team: UsersThree, policy: Scales, audit: ClockCounterClockwise, flag: Flag, glass: Warning, gear: Gear, blood: Drop,
} satisfies Record<string, Icon>;

export function StaffLayout({ children }: { children: ReactNode }) {
  const { user, logout, can } = useAuth();
  const { unread } = useLive();
  const nav = useNavigate();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [demo, setDemo] = useState(false);
  const { theme, toggle } = useTheme();

  const loadCounts = () => api.get('/analytics/workspace').then(setCounts).catch(() => {});
  useEffect(() => {
    void loadCounts();
    api.get('/public/config').then((c) => setDemo(!!c.demo)).catch(() => {});
  }, [loc.pathname]);
  useLiveRefresh(loadCounts);
  useEffect(() => {
    setOpen(false);
  }, [loc.pathname]);

  const groups: [string, Item[]][] = [
    [tr("Workspace"), [
      { to: '/staff', label: tr("Dashboard"), icon: IC.home },
      { to: '/staff/offers', label: tr("Organ offers"), icon: IC.offer, roles: ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'HLA_LAB', 'SOTTO_OFFICER'], count: counts.pendingOffers },
      { to: '/staff/cases', label: tr("Donor cases"), icon: IC.case, roles: ['ICU_PHYSICIAN', 'TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'HOSPITAL_ADMIN', 'SOTTO_OFFICER', 'BRAIN_DEATH_BOARD', 'HLA_LAB', 'LOGISTICS'] },
      { to: '/staff/recipients', label: tr("Waiting list"), icon: IC.list, roles: ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'HOSPITAL_ADMIN', 'SOTTO_OFFICER', 'HLA_LAB'] },
      { to: '/staff/compat', label: tr('AI compatibility'), icon: IC.ai, roles: ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'SOTTO_OFFICER', 'HLA_LAB'] },
      { to: '/staff/updates', label: tr("Patient & family updates"), icon: IC.update, roles: ['TRANSPLANT_COORDINATOR', 'SOTTO_OFFICER'], count: counts.pendingUpdates },
      { to: '/staff/approvals', label: tr("Approvals"), icon: IC.check, count: counts.pendingApprovals, roles: ['SYSTEM_ADMIN', 'SOTTO_OFFICER', 'HOSPITAL_ADMIN', 'TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'ICU_PHYSICIAN', 'BRAIN_DEATH_BOARD', 'HLA_LAB', 'AUTH_COMMITTEE', 'LOGISTICS'] },
    ]],
    [tr("Living donation"), [
      { to: '/staff/living', label: tr("Living donor pairs"), icon: IC.living, roles: ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'AUTH_COMMITTEE', 'SOTTO_OFFICER'] },
      { to: '/staff/exchange', label: tr("Paired exchange"), icon: IC.swap, roles: ['SOTTO_OFFICER', 'TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON'] },
    ]],
    [tr("Blood"), [
      { to: '/staff/blood', label: can('BLOOD_BANK_OFFICER') ? tr("Blood centre") : tr("Blood services"), icon: IC.blood, roles: ['BLOOD_BANK_OFFICER', 'TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'ICU_PHYSICIAN', 'HOSPITAL_ADMIN', 'SOTTO_OFFICER', 'SYSTEM_ADMIN'] },
    ]],
    [tr("Logistics"), [
      { to: '/staff/logistics', label: tr("Live transport board"), icon: IC.truck, roles: ['LOGISTICS', 'TRANSPLANT_COORDINATOR', 'SOTTO_OFFICER', 'TRANSPLANT_SURGEON', 'ICU_PHYSICIAN', 'HOSPITAL_ADMIN'], count: counts.inTransit },
      { to: '/staff/custody', label: tr("Chain of custody"), icon: IC.box, roles: ['LOGISTICS', 'TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON'] },
    ]],
    [tr("Governance"), [
      { to: '/staff/analytics', label: tr("Analytics & equity"), icon: IC.chart, roles: ['SOTTO_OFFICER', 'HOSPITAL_ADMIN', 'SYSTEM_ADMIN'] },
      { to: '/staff/letters', label: tr("Gratitude letters"), icon: IC.mail, roles: ['TRANSPLANT_COORDINATOR', 'SOTTO_OFFICER'] },
      { to: '/staff/admin/hospitals', label: tr("Hospitals"), icon: IC.hosp, roles: ['SOTTO_OFFICER', 'SYSTEM_ADMIN'] },
      { to: '/staff/admin/team', label: tr("Team & access"), icon: IC.team, roles: ['HOSPITAL_ADMIN', 'SOTTO_OFFICER', 'SYSTEM_ADMIN'] },
      { to: '/staff/admin/policy', label: tr("Allocation policy"), icon: IC.policy, roles: ['SOTTO_OFFICER'] },
      { to: '/staff/admin/flags', label: tr("Integrity flags"), icon: IC.flag, roles: ['SOTTO_OFFICER'] },
      { to: '/staff/admin/profile-requests', label: tr("Profile change requests"), icon: IC.team, roles: ['SOTTO_OFFICER', 'SYSTEM_ADMIN', 'HOSPITAL_ADMIN'] },
      { to: '/staff/admin/break-glass', label: tr("Emergency access"), icon: IC.glass, roles: ['SOTTO_OFFICER', 'HOSPITAL_ADMIN'] },
      { to: '/staff/admin/audit', label: tr("Audit log"), icon: IC.audit, roles: ['SOTTO_OFFICER', 'SYSTEM_ADMIN', 'HOSPITAL_ADMIN'] },
    ]],
  ];

  return (
    <div className="shell">
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label={tr("Main navigation")}>
        <Link to="/staff" className="brand" style={{ textDecoration: 'none' }}>
          <img src="/favicon.svg" width={32} height={32} alt="" />
          <span>{trn("Peer Organ India{0}", { 0: <small>{user?.org_name ?? tr("State network")}</small> })}</span>
        </Link>
        {groups.map(([g, items]) => {
          const visible = items.filter((i) => !i.roles || can(...i.roles));
          if (!visible.length) return null;
          return (
            <div key={g}>
              <div className="section">{g}</div>
              {visible.map((i) => (
                <NavLink key={i.to} to={i.to} end={i.to === '/staff'}>
                  {({ isActive }) => (
                    <>
                      <i.icon size={20} weight={isActive ? 'bold' : 'regular'} aria-hidden />
                      {i.label}
                      {!!i.count && <span className="count">{i.count}</span>}
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          );
        })}
        <div className="side-bottom">
          <NavLink to="/staff/settings"><Gear size={20} aria-hidden />{tr("Security and settings")}</NavLink>
          <NavLink to="/staff/profile" className="side-profile" title={tr("My profile")}>
            {() => (
              <>
                <span className="side-avatar" aria-hidden>{(user?.name ?? '?').replace(/^(Dr|Insp|Mr|Ms|Mrs)\.?\s+/, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>
                <span className="side-who">
                  <strong>{user?.name}</strong>
                  <small>{user?.roles.map((r) => ROLE_LABELS[r] ?? r)[0] ?? tr("Staff")}</small>
                </span>
                <CaretRight size={16} aria-hidden />
              </>
            )}
          </NavLink>
        </div>
      </aside>
      <div className="main">
        <LivingBackground />
        <header className="topbar">
          <button className="btn ghost sm menu-btn" onClick={() => setOpen(!open)} aria-label={open ? tr("Close menu") : tr("Open menu")} aria-expanded={open}>{open ? <X size={20} aria-hidden /> : <List size={20} aria-hidden />}</button>
          {demo && (
            <span className="demo-chip" tabIndex={0} title={tr("Demonstration environment: fictional people and hospitals, OTPs shown on screen, identity checks use mock ABDM / UIDAI adapters. This badge disappears automatically in production.")}>
              <Info size={16} weight="bold" aria-hidden />{" "}{tr("Demo data")}
            </span>
          )}
          <div className="grow" />
          <LangSwitch />
          <button className="btn ghost sm theme-toggle" onClick={toggle} aria-label={theme === 'dark' ? tr("Switch to light theme") : tr("Switch to dark theme")} title={theme === 'dark' ? tr("Light theme") : tr("Dark theme")}>
            {theme === 'dark' ? <Sun size={20} aria-hidden /> : <Moon size={20} aria-hidden />}
          </button>
          <Link to="/staff/notifications" className="btn ghost sm" aria-label={tr("Notifications, {0} unread", unread)}>
            <Bell size={20} aria-hidden /> {unread > 0 && <span className="badge danger">{unread}</span>}
          </Link>
          <div className="right small topbar-who">
            <div style={{ fontWeight: 600 }}>{user?.name}</div>
            <div className="faint">{user?.roles.map((r) => ROLE_LABELS[r] ?? r).join(' · ')}</div>
          </div>
          <button className="btn sm" aria-label={tr("Sign out")} onClick={async () => { await logout(); nav('/login/staff'); }}><SignOut size={16} aria-hidden /><span className="topbar-label">{tr("Sign out")}</span></button>
        </header>
        <main className="content" id="main">{children}</main>
      </div>
    </div>
  );
}
