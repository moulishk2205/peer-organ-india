import { Link, Navigate, useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useLive, useLiveRefresh } from '../../lib/live';
import { fmtDateTime, fmtRelative, organLabel, title } from '../../lib/format';
import { Badge, Card, Countdown, Empty, Loading, useAsync } from '../../components/ui';
import { Lifeline, OrganIcon, ViabilityRing } from '../../components/brand';
import { CheckCircle } from '@phosphor-icons/react';
import { Briefing } from '../../components/AiAssist';
import { MySignatures } from '../../components/ESign';
import { tr, trn, trs } from '../../lib/i18n';

type W = Record<string, number | null>;
type Prio = { key: string; n: number; text: string; to: string; tone: 'danger' | 'warn' | 'ok' | ''; roles: string[] };

/**
 * Role-aware dashboard. Every role sees the work that is theirs first ("priorities"), then the
 * panels relevant to their job. A user with several roles sees the union, deduplicated.
 */
function priorities(w: W): Prio[] {
  const n = (k: string) => Number(w[k] ?? 0);
  const list: Prio[] = [
    { key: 'offers', n: n('pendingOffers'), text: 'organ offers need a decision before their timers end', to: '/staff/offers', tone: 'danger', roles: ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'SOTTO_OFFICER'] },
    { key: 'xm', n: n('pendingCrossmatches'), text: 'crossmatches waiting for a laboratory result', to: '/staff/offers', tone: 'danger', roles: ['HLA_LAB', 'TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON'] },
    { key: 'tests', n: n('awaitingTests'), text: 'potential donors awaiting brainstem death evaluation', to: '/staff/cases', tone: 'warn', roles: ['ICU_PHYSICIAN', 'BRAIN_DEATH_BOARD', 'TRANSPLANT_COORDINATOR', 'SOTTO_OFFICER'] },
    { key: 'consent', n: n('awaitingConsent'), text: 'families to counsel for consent', to: '/staff/cases', tone: 'warn', roles: ['TRANSPLANT_COORDINATOR'] },
    { key: 'transit', n: n('inTransit'), text: 'organs between acceptance and transplant', to: '/staff/logistics', tone: 'warn', roles: ['LOGISTICS', 'TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'SOTTO_OFFICER'] },
    { key: 'updates', n: n('pendingUpdates'), text: tr("patient / family updates waiting for your approval"), to: '/staff/updates', tone: 'warn', roles: ['TRANSPLANT_COORDINATOR', 'SOTTO_OFFICER'] },
    { key: 'approvals', n: n('pendingApprovals'), text: tr("actions waiting for a second person’s approval"), to: '/staff/approvals', tone: 'warn', roles: ['TRANSPLANT_COORDINATOR', 'HOSPITAL_ADMIN', 'SOTTO_OFFICER'] },
    { key: 'escalated', n: n('escalated'), text: tr("organs escalated to ROTTO / NOTTO"), to: '/staff/cases', tone: 'danger', roles: ['SOTTO_OFFICER'] },
    { key: 'flags', n: n('openFlags'), text: tr("open integrity / antitrafficking flags"), to: '/staff/admin/flags', tone: 'warn', roles: ['SOTTO_OFFICER'] },
    { key: 'hosp', n: n('pendingHospitals'), text: 'hospital applications to verify', to: '/staff/admin/hospitals', tone: 'warn', roles: ['SOTTO_OFFICER'] },
    { key: 'bg', n: n('unreviewedBreakGlass'), text: 'emergency access uses to review', to: '/staff/admin/break-glass', tone: 'warn', roles: ['SOTTO_OFFICER', 'HOSPITAL_ADMIN'] },
    { key: 'hear', n: n('upcomingHearings'), text: tr("Authorisation Committee hearings awaiting a decision"), to: '/staff/living', tone: 'warn', roles: ['AUTH_COMMITTEE', 'SOTTO_OFFICER'] },
    { key: 'mfa', n: n('staffWithoutMfa'), text: 'staff accounts without two step verification', to: '/staff/admin/team', tone: 'warn', roles: ['HOSPITAL_ADMIN'] },
  ];
  return list;
}

/** Blood centre officers have their own workspace; everyone else gets the transplant dashboard. */
export default function Dashboard() {
  const { user } = useAuth();
  if (user && user.roles.length > 0 && user.roles.every((r) => r === 'BLOOD_BANK_OFFICER')) return <Navigate to="/staff/blood" replace />;
  return <TransplantDashboard />;
}

function TransplantDashboard() {
  const { user, can, stateWide } = useAuth();
  const { notifications } = useLive();
  const nav = useNavigate();
  const ws = useAsync(() => api.get<W>('/analytics/workspace'), []);
  const isOffers = can('TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'HLA_LAB', 'SOTTO_OFFICER');
  const isCases = can('ICU_PHYSICIAN', 'TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'HOSPITAL_ADMIN', 'SOTTO_OFFICER', 'BRAIN_DEATH_BOARD', 'HLA_LAB');
  const isLogistics = can('LOGISTICS', 'TRANSPLANT_COORDINATOR', 'SOTTO_OFFICER', 'TRANSPLANT_SURGEON');
  const isCommittee = can('AUTH_COMMITTEE');
  const offers = useAsync(() => (isOffers ? api.get<any[]>('/offers?status=PENDING') : Promise.resolve([])), []);
  const xms = useAsync(() => (can('HLA_LAB') ? api.get<any[]>('/offers?status=ACCEPTED') : Promise.resolve([])), []);
  const cases = useAsync(() => (isCases ? api.get<any[]>('/cases') : Promise.resolve([])), []);
  const board = useAsync(() => (isLogistics ? api.get<any[]>('/logistics/board') : Promise.resolve([])), []);
  const pairs = useAsync(() => (isCommittee ? api.get<any[]>('/living/pairs') : Promise.resolve([])), []);
  useLiveRefresh(() => { void ws.reload(); void offers.reload(); void cases.reload(); void board.reload(); void xms.reload(); });

  const w = ws.data ?? {};
  const mine = priorities(w).filter((p) => user && p.roles.some((r) => user.roles.includes(r)));
  const active = mine.filter((p) => p.n > 0);
  const openCases = (cases.data ?? []).filter((c) => !['CLOSED', 'NOT_PROCEEDING'].includes(c.stage));
  const testCases = openCases.filter((c) => ['ALERT', 'BRAIN_DEATH_TESTING'].includes(c.stage));
  const pendingXm = (xms.data ?? []).filter((o) => o.crossmatch?.status === 'PENDING');
  const hour = new Date().getHours();

  return (
    <>
      <div className="dash-hero">
        <div>
          <div className="faint" style={{ textTransform: 'uppercase', letterSpacing: '0.12em', fontSize: 12 }}>{stateWide ? tr("State control centre") : user?.org_name}</div>
          <h1 style={{ marginTop: 4 }}>{tr("Good")}{" "}{hour < 12 ? tr("morning") : hour < 17 ? tr("afternoon") : tr("evening")}, {user?.name}</h1>
          <p className="muted" style={{ marginTop: 4 }}>{user?.roleLabels?.join(' · ')}</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {can('ICU_PHYSICIAN', 'TRANSPLANT_COORDINATOR') && <Link className="btn primary" to="/staff/cases/new">{tr("Report potential donor")}</Link>}
          {can('TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON') && !stateWide && <Link className="btn" to="/staff/recipients/new">{tr("List a patient")}</Link>}
          <Lifeline height={36} />
        </div>
      </div>

      <Briefing />
        <MySignatures />
        <Card title={tr("Your priorities now")} className="accent">
        {ws.loading ? <Loading /> : active.length === 0 ? (
          <p className="ok-text row" style={{ gap: 8 }}><CheckCircle size={20} weight="fill" aria-hidden />{tr("Nothing urgent waiting for you. New offers, alerts and approvals will appear here instantly.")}</p>
        ) : (
          <div className="grid cols-2" style={{ gap: 8 }}>
            {active.map((p) => (
              <Link key={p.key} to={p.to} className={`priority ${p.tone}`}><span className="n">{p.n}</span><span>{trs(p.text)}</span></Link>
            ))}
          </div>
        )}
        {user?.roles.includes('HOSPITAL_ADMIN') && w.thotaDaysLeft !== null && w.thotaDaysLeft !== undefined && Number(w.thotaDaysLeft) < 120 && (
          <div className={`alert-box ${Number(w.thotaDaysLeft) < 30 ? 'error' : 'warn'}`} style={{ marginTop: 8 }}>{trn("THOTA registration expires in {0} days — renew to keep receiving offers.", { 0: w.thotaDaysLeft })}</div>
        )}
      </Card>

      <div className="grid cols-2" style={{ marginTop: 16 }}>
        {isOffers && (
          <Card title={tr("Organ offers waiting for a decision")} actions={<Link to="/staff/offers" className="small">{tr("All offers")}</Link>} pad={false}>
            {offers.loading ? <Loading /> : !offers.data?.length ? <Empty>{tr("No pending offers.")}</Empty> : (
              <table className="table">
                <thead><tr><th>{tr("Organ")}</th><th>{tr("Recipient")}</th><th>{tr("Donor")}</th><th>{tr("Time left")}</th></tr></thead>
                <tbody>
                  {offers.data.slice(0, 8).map((o) => (
                    <tr key={o.id} className="clickable" onClick={() => nav(`/staff/offers/${o.id}`)}>
                      <td><span className="row" style={{ gap: 4 }}><OrganIcon organ={o.organ} size={18} /><Link to={`/staff/offers/${o.id}`}>{organLabel(o.organ, o.laterality)}</Link></span><div className="faint">{trn("Rank #{0} · wave {1}", { 0: o.rank, 1: o.wave })}</div></td>
                      <td>{o.registry_id}<div className="faint">{o.hospital_name}</div></td>
                      <td>{o.donor_age}{tr("y")}{" "}{o.donor_sex} · {o.donor_blood_group}<div className="faint">{o.donor_hospital}</div></td>
                      <td><Countdown to={o.expires_at} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        )}

        {can('HLA_LAB') && (
          <Card title={tr("Crossmatches to record")} pad={false}>
            {xms.loading ? <Loading /> : !pendingXm.length ? <Empty>{tr("No crossmatches pending.")}</Empty> : (
              <table className="table"><tbody>
                {pendingXm.map((o) => <tr key={o.id} className="clickable" onClick={() => nav(`/staff/offers/${o.id}`)}><td><span className="row" style={{ gap: 4 }}><OrganIcon organ={o.organ} size={18} />{title(o.organ)}</span></td><td>{o.registry_id}</td><td className="faint">{o.case_no}</td></tr>)}
              </tbody></table>
            )}
          </Card>
        )}

        {can('ICU_PHYSICIAN', 'BRAIN_DEATH_BOARD') && (
          <Card title={tr("Potential donors in evaluation")} pad={false}>
            {cases.loading ? <Loading /> : !testCases.length ? <Empty>{tr("No patients in brainstem death evaluation.")}</Empty> : (
              <table className="table"><tbody>
                {testCases.map((c) => <tr key={c.id} className="clickable" onClick={() => nav(`/staff/cases/${c.id}`)}><td className="mono">{c.case_no}</td><td>{c.age}{tr("y")}{" "}{c.sex}<div className="faint">{c.cause_of_death}</div></td><td><Badge status={c.stage} /></td><td className="faint">{fmtRelative(c.created_at)}</td></tr>)}
              </tbody></table>
            )}
          </Card>
        )}

        {isCases && !can('ICU_PHYSICIAN', 'BRAIN_DEATH_BOARD') && (
          <Card title={tr("Open donor cases")} actions={<Link to="/staff/cases" className="small">{tr("All cases")}</Link>} pad={false}>
            {cases.loading ? <Loading /> : !openCases.length ? <Empty>{tr("No open donor cases.")}</Empty> : (
              <table className="table">
                <thead><tr><th>{tr("Case")}</th><th>{tr("Stage")}</th><th>{tr("Organs")}</th></tr></thead>
                <tbody>
                  {openCases.slice(0, 8).map((c) => (
                    <tr key={c.id} className="clickable" onClick={() => nav(`/staff/cases/${c.id}`)}>
                      <td><span className="mono">{c.case_no}</span><div className="faint">{c.hospital_name} · {fmtRelative(c.created_at)}</div></td>
                      <td><Badge status={c.stage} /></td>
                      <td><span className="row" style={{ gap: 4 }}>{(c.organs ?? []).map((o: any, i: number) => <span key={i} title={`${title(o.organ)}: ${title(o.status)}`} className={o.status === 'TRANSPLANTED' ? 'ok-text' : o.status === 'DISCARDED' ? 'danger-text' : ''}><OrganIcon organ={o.organ} size={18} /></span>)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        )}

        {isLogistics && (
          <Card title={tr("Organs on the move")} actions={<Link to="/staff/logistics" className="small">{tr("Transport board")}</Link>}>
            {board.loading ? <Loading /> : !board.data?.length ? <Empty>{tr("No organs in transit.")}</Empty> : (
              <div className="stack">
                {board.data.slice(0, 5).map((b) => (
                  <Link key={b.id} to="/staff/logistics" className="row" style={{ color: 'inherit', textDecoration: 'none', gap: 12 }}>
                    <ViabilityRing hoursLeft={b.viability.hoursLeft} maxHours={b.viability.maxHours} size={52} />
                    <div className="grow">
                      <div className="row" style={{ gap: 4 }}><OrganIcon organ={b.organ} size={18} /><strong>{title(b.organ)}</strong> <Badge status={b.status} />{b.atRisk && <Badge tone="danger">{tr("At risk")}</Badge>}</div>
                      <div className="faint">{trn("{0} to {1}", { 0: b.donor_hospital, 1: b.recipient_hospital ?? '—' })}{b.transport ? tr(" · {0} · ETA {1} min", title(b.transport.mode), b.transport.eta_minutes) : tr(" · transport not planned")}</div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </Card>
        )}

        {isCommittee && (
          <Card title={tr("Living-donation hearings")} pad={false}>
            {pairs.loading ? <Loading /> : !(pairs.data ?? []).filter((p) => p.status === 'COMMITTEE_SCHEDULED').length ? <Empty>{tr("No hearings scheduled.")}</Empty> : (
              <table className="table"><tbody>
                {(pairs.data ?? []).filter((p) => p.status === 'COMMITTEE_SCHEDULED').map((p) => <tr key={p.id} className="clickable" onClick={() => nav(`/staff/living/${p.id}`)}><td className="mono">{p.pair_no}</td><td>{p.hospital_name}</td><td>{title(p.relation_category)}</td><td>{p.open_flags ? <Badge tone="warn">{trn("{0} flag(s)", { 0: p.open_flags })}</Badge> : null}</td></tr>)}
              </tbody></table>
            )}
          </Card>
        )}

        <Card title={tr("Recent notifications")} actions={<Link to="/staff/notifications" className="small">{tr("All")}</Link>}>
          {!notifications.length ? <Empty>{tr("Nothing yet.")}</Empty> : (
            <ul className="timeline">
              {notifications.slice(0, 6).map((n) => (
                <li key={n.id}>
                  <div className="row between"><span className={n.severity === 'critical' ? 'danger-text' : ''}>{n.link ? <Link to={n.link} className="quiet-link">{trs(n.title)}</Link> : n.title}</span><span className="faint nowrap">{fmtRelative(n.created_at)}</span></div>
                  {n.body && <div className="faint">{n.body}</div>}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={tr("Your responsibilities")}>
          <ul className="small" style={{ margin: 0, paddingLeft: 16, lineHeight: 1.9 }}>
            {can('ICU_PHYSICIAN') && <li>{tr("Report every ventilated patient with GCS 3 and a irreversible cause as a potential donor.")}</li>}
            {can('BRAIN_DEATH_BOARD') && <li>{tr("Record both brainstem death tests (≥ 6 h apart) with all four board members present.")}</li>}
            {can('TRANSPLANT_COORDINATOR') && <li>{tr("Keep waiting list data current, and review patient/family updates before they are shared.")}</li>}
            {can('TRANSPLANT_SURGEON', 'TRANSPLANT_COORDINATOR') && <li>{tr("Answer offers before the timer ends; give an honest decline reason.")}</li>}
            {can('HLA_LAB') && <li>{tr("Record crossmatch results as soon as they are available.")}</li>}
            {can('LOGISTICS') && <li>{tr("Scan every handoff of an organ box; report any broken seal or temperature excursion.")}</li>}
            {can('AUTH_COMMITTEE') && <li>{tr("Hear donor and recipient separately; confirm there is no payment or coercion.")}</li>}
            {can('SOTTO_OFFICER') && <li>{tr("Review escalations, integrity flags, emergency access and approvals every day.")}</li>}
            {can('HOSPITAL_ADMIN') && <li>{tr("Keep your THOTA licence current and remove access for staff who leave.")}</li>}
            <li>{tr("Never share your password or authenticator codes. Everything is recorded in the audit log.")}</li>
          </ul>
          <p className="faint" style={{ marginTop: 8 }}>{trn("Last refreshed {0}", { 0: fmtDateTime(new Date()) })}</p>
        </Card>
      </div>
    </>
  );
}
