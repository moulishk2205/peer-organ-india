import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { IdentificationBadge, UserCircle } from '@phosphor-icons/react';
import { PublicLayout } from '../../components/PublicLayout';
import { DemoAccounts } from '../../components/DemoAccounts';
import { StaffSignInForm } from './StaffLogin';
import { CitizenSignInForm } from './CitizenLogin';
import { tr } from '../../lib/i18n';

type Who = 'citizen' | 'authority';

const OPTIONS: { key: Who; label: string; sub: string; icon: typeof UserCircle }[] = [
  { key: 'citizen', label: tr("Citizen"), sub: tr("Donors, families, patients and blood donors. Mobile and OTP."), icon: UserCircle },
  { key: 'authority', label: tr("Authority"), sub: tr("Hospital, blood centre and State staff. Work email and 2-step code."), icon: IdentificationBadge },
];

/**
 * One sign in page with a clear choice between citizen and authority accounts, so nobody has to
 * hunt for the right door. /login/citizen and /login/staff open with that side already chosen.
 */
export default function SignIn({ initial }: { initial?: Who }) {
  const nav = useNavigate();
  const loc = useLocation();
  const [who, setWho] = useState<Who>(initial ?? (new URLSearchParams(loc.search).get('next')?.startsWith('/staff') ? 'authority' : 'citizen'));
  useEffect(() => {
    if (initial) setWho(initial);
  }, [initial]);

  const choose = (w: Who) => {
    setWho(w);
    nav(`/login/${w === 'authority' ? 'staff' : 'citizen'}${loc.search}`, { replace: true });
  };

  return (
    <PublicLayout>
      <div className="auth-layout">
        <div className="auth-card">
          <div className="who-switch" role="radiogroup" aria-label={tr("Who is signing in?")}>
            {OPTIONS.map((o) => (
              <button
                key={o.key}
                type="button"
                role="radio"
                aria-checked={who === o.key}
                className={who === o.key ? 'on' : ''}
                onClick={() => choose(o.key)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                    e.preventDefault();
                    choose(o.key === 'citizen' ? 'authority' : 'citizen');
                  }
                }}
                tabIndex={who === o.key ? 0 : -1}
              >
                <o.icon size={20} weight={who === o.key ? 'fill' : 'regular'} aria-hidden />
                <span>
                  <strong>{o.label}</strong>
                  <small>{o.sub}</small>
                </span>
              </button>
            ))}
          </div>
          {who === 'citizen' ? <CitizenSignInForm /> : <StaffSignInForm />}
        </div>
        <DemoAccounts kind={who === 'citizen' ? 'citizen' : 'staff'} />
      </div>
    </PublicLayout>
  );
}
