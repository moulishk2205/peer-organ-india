import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { LiveProvider } from './lib/live';
import { Loading, Toasts } from './components/ui';
import { StaffLayout } from './components/StaffLayout';
import { Assistant } from './components/Assistant';
import './pages/citizen/citizen.css';

// Public & citizen
import Landing from './pages/public/Landing';
import { tr } from './lib/i18n';
const Learn = lazy(() => import('./pages/public/Learn'));
const Transparency = lazy(() => import('./pages/public/Transparency'));
const SignIn = lazy(() => import('./pages/public/SignIn'));
const BloodPublic = lazy(() => import('./pages/blood/BloodPublic'));
const SignPage = lazy(() => import('./pages/public/SignPage'));
const InviteAccept = lazy(() => import('./pages/public/InviteAccept'));
const HospitalApply = lazy(() => import('./pages/public/HospitalApply'));
const VerifyPledge = lazy(() => import('./pages/public/VerifyPledge'));
const CitizenHome = lazy(() => import('./pages/citizen/CitizenHome'));
const Privacy = lazy(() => import('./pages/public/Legal').then((m) => ({ default: m.Privacy })));
const Terms = lazy(() => import('./pages/public/Legal').then((m) => ({ default: m.Terms })));
const NotFoundPage = lazy(() => import('./pages/public/Legal').then((m) => ({ default: m.NotFound })));

// Staff — general
const Dashboard = lazy(() => import('./pages/staff/Dashboard'));
const Notifications = lazy(() => import('./pages/staff/Notifications'));
const Updates = lazy(() => import('./pages/staff/Updates'));
// Staff — clinical
const CasesList = lazy(() => import('./pages/staff/clinical/CasesList'));
const NewCase = lazy(() => import('./pages/staff/clinical/NewCase'));
const CaseDetail = lazy(() => import('./pages/staff/clinical/CaseDetail'));
const OffersList = lazy(() => import('./pages/staff/clinical/OffersList'));
const OfferDetail = lazy(() => import('./pages/staff/clinical/OfferDetail'));
const RecipientsList = lazy(() => import('./pages/staff/clinical/RecipientsList'));
const RecipientForm = lazy(() => import('./pages/staff/clinical/RecipientForm'));
const RecipientDetail = lazy(() => import('./pages/staff/clinical/RecipientDetail'));
const CompatChecker = lazy(() => import('./pages/staff/clinical/CompatChecker'));
// Staff — operations & governance
const LivingList = lazy(() => import('./pages/staff/ops/LivingList'));
const LivingNew = lazy(() => import('./pages/staff/ops/LivingNew'));
const LivingDetail = lazy(() => import('./pages/staff/ops/LivingDetail'));
const Exchange = lazy(() => import('./pages/staff/ops/Exchange'));
const LogisticsBoard = lazy(() => import('./pages/staff/ops/LogisticsBoard'));
const Custody = lazy(() => import('./pages/staff/ops/Custody'));
const Approvals = lazy(() => import('./pages/staff/ops/Approvals'));
const Letters = lazy(() => import('./pages/staff/ops/Letters'));
const Analytics = lazy(() => import('./pages/staff/ops/Analytics'));
const Hospitals = lazy(() => import('./pages/staff/ops/Hospitals'));
const Team = lazy(() => import('./pages/staff/ops/Team'));
const Policy = lazy(() => import('./pages/staff/ops/Policy'));
const Audit = lazy(() => import('./pages/staff/ops/Audit'));
const Flags = lazy(() => import('./pages/staff/ops/Flags'));
const BreakGlass = lazy(() => import('./pages/staff/ops/BreakGlass'));
const Settings = lazy(() => import('./pages/staff/ops/Settings'));
const BloodStaff = lazy(() => import('./pages/blood/BloodStaff'));
const ProfileRequests = lazy(() => import('./pages/staff/ops/ProfileRequests'));
const StaffProfile = lazy(() => import('./pages/staff/StaffProfile'));

/** Sets a sensible tab title per route; pages with their own title (landing, legal) override it. */
function RouteTitle() {
  const loc = useLocation();
  useEffect(() => {
    const p = loc.pathname;
    const name = p.startsWith('/staff') ? (p.split('/')[2] ? p.split('/').pop()!.replace(/-/g, ' ') : 'dashboard') : p === '/me' ? 'my dashboard' : p.startsWith('/login') ? 'sign in' : p.slice(1).split('/')[0] || '';
    if (name) document.title = tr("{0}{1} · Peer Organ India", name.charAt(0).toUpperCase(), name.slice(1));
  }, [loc.pathname]);
  return null;
}

function RequireStaff({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Loading />;
  if (!user || user.kind !== 'STAFF') return <Navigate to={`/login/staff?next=${encodeURIComponent(loc.pathname)}`} replace />;
  if (user.mfaRequired && loc.pathname !== '/staff/settings') return <Navigate to="/staff/settings?enrolMfa=1" replace />;
  return <>{children}</>;
}

function RequireCitizen({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  if (!user) return <Navigate to="/login/citizen" replace />;
  if (user.kind !== 'CITIZEN') return <Navigate to="/staff" replace />;
  return <>{children}</>;
}

const S = (el: ReactNode) => <RequireStaff><StaffLayout>{el}</StaffLayout></RequireStaff>;

export default function App() {
  return (
    <>
      <AuthProvider>
        <LiveProvider>
          <BrowserRouter>
            <RouteTitle />
            <Suspense fallback={<Loading />}>
              <Routes>
                <Route path="/" element={<Landing />} />
                <Route path="/learn" element={<Learn />} />
                <Route path="/transparency" element={<Transparency />} />
                <Route path="/login" element={<SignIn />} />
                <Route path="/login/staff" element={<SignIn initial="authority" />} />
                <Route path="/login/citizen" element={<SignIn initial="citizen" />} />
                <Route path="/blood" element={<BloodPublic />} />
                <Route path="/sign/:token" element={<SignPage />} />
                <Route path="/invite/:token" element={<InviteAccept />} />
                <Route path="/hospitals/apply" element={<HospitalApply />} />
                <Route path="/verify/:pledgeNo" element={<VerifyPledge />} />
                <Route path="/privacy" element={<Privacy />} />
                <Route path="/terms" element={<Terms />} />
                <Route path="/me" element={<RequireCitizen><CitizenHome /></RequireCitizen>} />

                <Route path="/staff" element={S(<Dashboard />)} />
                <Route path="/staff/notifications" element={S(<Notifications />)} />
                <Route path="/staff/updates" element={S(<Updates />)} />
                <Route path="/staff/cases" element={S(<CasesList />)} />
                <Route path="/staff/cases/new" element={S(<NewCase />)} />
                <Route path="/staff/cases/:id" element={S(<CaseDetail />)} />
                <Route path="/staff/offers" element={S(<OffersList />)} />
                <Route path="/staff/offers/:id" element={S(<OfferDetail />)} />
                <Route path="/staff/recipients" element={S(<RecipientsList />)} />
                <Route path="/staff/recipients/new" element={S(<RecipientForm />)} />
                <Route path="/staff/recipients/:id" element={S(<RecipientDetail />)} />
                <Route path="/staff/compat" element={S(<CompatChecker />)} />
                <Route path="/staff/living" element={S(<LivingList />)} />
                <Route path="/staff/living/new" element={S(<LivingNew />)} />
                <Route path="/staff/living/:id" element={S(<LivingDetail />)} />
                <Route path="/staff/exchange" element={S(<Exchange />)} />
                <Route path="/staff/logistics" element={S(<LogisticsBoard />)} />
                <Route path="/staff/custody" element={S(<Custody />)} />
                <Route path="/staff/custody/:code" element={S(<Custody />)} />
                <Route path="/staff/approvals" element={S(<Approvals />)} />
                <Route path="/staff/letters" element={S(<Letters />)} />
                <Route path="/staff/analytics" element={S(<Analytics />)} />
                <Route path="/staff/admin/hospitals" element={S(<Hospitals />)} />
                <Route path="/staff/admin/team" element={S(<Team />)} />
                <Route path="/staff/admin/policy" element={S(<Policy />)} />
                <Route path="/staff/admin/audit" element={S(<Audit />)} />
                <Route path="/staff/admin/flags" element={S(<Flags />)} />
                <Route path="/staff/admin/break-glass" element={S(<BreakGlass />)} />
                <Route path="/staff/admin/profile-requests" element={S(<ProfileRequests />)} />
                <Route path="/staff/blood" element={S(<BloodStaff />)} />
                <Route path="/staff/profile" element={S(<StaffProfile />)} />
                <Route path="/staff/settings" element={S(<Settings />)} />
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
            </Suspense>
            <Toasts />
            <Assistant />
          </BrowserRouter>
        </LiveProvider>
      </AuthProvider>
    </>
  );
}
