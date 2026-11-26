import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAsync } from './ui';
import { ArrowRight, CaretDown } from '@phosphor-icons/react';
import { landing } from '../pages/public/StaffLogin';
import { tr, trn, trs } from '../lib/i18n';

type StaffAcc = { email: string; name: string; roles: string[]; roleLabels: string[]; designation: string | null; org_name: string | null; org_type: string | null };
type CitizenAcc = { phone: string; label: string; description: string; tab?: string };

/** What each role does, shown so testers know which dashboard they are about to open. */
const ROLE_HINT: Record<string, string> = {
  TRANSPLANT_COORDINATOR: tr("Runs allocation, answers offers, publishes patient updates"),
  TRANSPLANT_SURGEON: tr("Accepts or declines organ offers, records transplants"),
  ICU_PHYSICIAN: tr("Reports potential donors from the ICU"),
  BRAIN_DEATH_BOARD: tr("Certifies brainstem death (Form 10)"),
  HLA_LAB: tr("Records crossmatch results"),
  LOGISTICS: tr("Plans transport, scans custody handoffs"),
  HOSPITAL_ADMIN: tr("Manages staff, licence and emergency access reviews"),
  BLOOD_BANK_OFFICER: tr("Collects, tests and issues blood; runs camps and donor appeals"),
  SOTTO_OFFICER: tr("State control centre: approvals, flags, policy, exchange"),
  AUTH_COMMITTEE: tr("Decides living-donation hearings"),
  SYSTEM_ADMIN: tr("Platform administration and audit"),
};

/**
 * One account per distinct job, in the order a demo usually flows. Everyone else (the same role
 * at another hospital) goes into the collapsed "More demo accounts" list.
 */
const FEATURED = [
  'coord.chennai@demo.in',
  'surgeon.chennai@demo.in',
  'icu.chennai@demo.in',
  'neuro.chennai@demo.in',
  'lab.chennai@demo.in',
  'logistics.chennai@demo.in',
  'admin.chennai@demo.in',
  'bank.chennai@demo.in',
  'sotto@demo.in',
  'committee1@demo.in',
  'admin@demo.in',
];

/** Citizens with a distinct dashboard; the first four are the core organ journeys. */
const CORE_CITIZENS = 4;

/**
 * One-click sign in for the seeded demonstration accounts. The server only enables this in
 * development or when DEMO_LOGIN=true (training / staging), never in production.
 */
export function DemoAccounts({ kind }: { kind: 'staff' | 'citizen' }) {
  const { setUser } = useAuth();
  const nav = useNavigate();
  const q = useAsync(() => api.get<{ enabled: boolean; staff: StaffAcc[]; citizens: CitizenAcc[] }>('/auth/demo-accounts'), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!q.data?.enabled) return null;

  const enter = async (key: string, body: { email?: string; phone?: string }, to: string | ((roles: string[]) => string)) => {
    setBusy(key);
    setError(null);
    try {
      const r = await api.post('/auth/demo-login', body);
      setUser(r.user);
      nav(typeof to === 'function' ? to(r.user.roles ?? []) : to);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (kind === 'citizen') {
    const row = (c: CitizenAcc) => (
      <button key={c.phone} className="demo-row" disabled={!!busy} onClick={() => enter(c.phone, { phone: c.phone }, c.tab ? `/me?tab=${c.tab}` : '/me')}>
        <span>
          <strong>{trs(c.label)}</strong> <span className="mono faint">· {c.phone}</span>
          <div className="demo-role">{trs(c.description)}</div>
        </span>
        <span className="demo-go">{busy === c.phone ? tr("Opening…") : <>{tr("Open")}{" "}<ArrowRight size={12} weight="bold" aria-hidden /></>}</span>
      </button>
    );
    const core = q.data.citizens.slice(0, CORE_CITIZENS);
    const more = q.data.citizens.slice(CORE_CITIZENS);
    return (
      <aside className="demo-panel" aria-label={tr("Demo accounts")}>
        <h3>{tr("Try a demo citizen")}</h3>
        <p className="faint">{tr("One click opens that person's own dashboard. Fictional people, no OTP needed.")}</p>
        {core.map(row)}
        {more.length > 0 && (
          <details className="demo-more">
            <summary>{trn("More demo citizens ({0})", { 0: more.length })}{" "}<CaretDown size={12} weight="bold" aria-hidden /></summary>
            {more.map(row)}
          </details>
        )}
        {error && <div className="alert-box error" style={{ marginTop: 8 }}>{error}</div>}
      </aside>
    );
  }

  const byEmail = new Map(q.data.staff.map((s) => [s.email, s]));
  const featured = FEATURED.map((e) => byEmail.get(e)).filter(Boolean) as StaffAcc[];
  const featuredSet = new Set(featured.map((s) => s.email));
  const rest = q.data.staff.filter((s) => !featuredSet.has(s.email));
  const groups = new Map<string, StaffAcc[]>();
  for (const s of rest) {
    const g = s.org_type === 'STATE_AUTHORITY' ? tr("State authority (SOTTO)") : s.org_name ?? tr("Other");
    groups.set(g, [...(groups.get(g) ?? []), s]);
  }
  const row = (s: StaffAcc, showOrg: boolean) => (
    <button key={s.email} className="demo-row" disabled={!!busy} onClick={() => enter(s.email, { email: s.email }, (roles) => landing(roles))}>
      <span>
        <strong>{s.roleLabels[0]}</strong> <span className="faint">· {s.name}</span>
        <div className="demo-role">{ROLE_HINT[s.roles[0]] ?? s.designation}{showOrg && s.org_name ? ` · ${s.org_name.replace(/ \(Demo\)$/, '')}` : ''}</div>
      </span>
      <span className="demo-go">{busy === s.email ? tr("Opening…") : <>{tr("Enter")}{" "}<ArrowRight size={12} weight="bold" aria-hidden /></>}</span>
    </button>
  );
  return (
    <aside className="demo-panel" aria-label={tr("Demo accounts")}>
      <h3>{tr("Demo authority accounts")}</h3>
      <p className="faint">{trn("One of each role. Click to sign in and land on that role's dashboard. Every password is {0} if you prefer typing.", { 0: <span className="mono">{tr("Demo@Organ2026")}</span> })}</p>
      {featured.map((s) => row(s, true))}
      {rest.length > 0 && (
        <details className="demo-more">
          <summary>{trn("More demo accounts ({0}): same roles at other hospitals", { 0: rest.length })}{" "}<CaretDown size={12} weight="bold" aria-hidden /></summary>
          {[...groups.entries()].map(([g, list]) => (
            <div key={g} className="demo-group">
              <div className="demo-group-label">{g}</div>
              {list.map((s) => row(s, false))}
            </div>
          ))}
        </details>
      )}
      {error && <div className="alert-box error" style={{ marginTop: 8 }}>{error}</div>}
    </aside>
  );
}
